const customerService = {};
const commonUtil = require("../../../../shared/helpers/commonUtil");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const AppError = require('../../../../shared/errors/AppError');
const customerRepository = require("./customer.repository");
const prisma = require("../../../../shared/prisma/prisma");
const { shouldAutoCreateUser, createLinkedUser, syncLinkedUser } = require("../../../../shared/helpers/autoUserHelper");
const {
    generateApiKey,
    mapGstDetail,
    mapContacts,
    mapCustomerAddress,
    mapGstDetailForUpdate,
    mapContactsForUpdate,
    mapCustomerAddressForUpdate,
} = require("./customer.mapper");

async function shouldAutoCreateCustomerUser(clientId, companyId) {
    return shouldAutoCreateUser({
        clientId,
        companyId,
        moduleName: "Master Data",
        subModuleName: "Credit Control",
        componentName: "Customer Master",
    });
}

customerService.addCustomer = async (body) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const customerData = await customerRepository.findCustomerByName(tx, body.clientId, body.name, body.companyId);
            if (customerData) {
                throw AppError.badRequest("Customer already exists");
            }

            const autoCreateUser = await shouldAutoCreateCustomerUser(body.clientId, body.companyId);

            body.customerApiKey = generateApiKey(12);

            if (body.autoCodeGenerated === false) {
                if (!body.code || !String(body.code).trim()) {
                    throw AppError.badRequest("customerCode is required when autoCodeGenerated is false");
                }
            } else {
                body.code = await commonUtil.autoGenerateCode("MST_CC_Customer", "CUST", "code", body.clientId, body.companyId);
                body.autoCodeGenerated = true;
            }
            body.nameCode = `${body.name} (${body.code})`;

            if (Array.isArray(body.gstDetail)) {
                body.gstDetail = mapGstDetail(body.gstDetail);
            }

            if (Array.isArray(body.contacts)) {
                body.contacts = mapContacts(body.contacts);
            }

            if (Array.isArray(body.customerAddress)) {
                body.customerAddress = mapCustomerAddress(body.customerAddress);
            }

            const created = await customerRepository.createCustomer(tx, body);

            if (autoCreateUser) {
                await createLinkedUser({
                    tx,
                    entityType: "CUSTOMER",
                    linkField: "customerId",
                    entityId: created.id,
                    name: created.name,
                    email: created.email,
                    mobile: created.mobile,
                    clientId: created.clientId,
                    companyId: created.companyId,
                    createdBy: created.createdBy,
                    createdById: created.createdById,
                });
            }

            return {
                message: "Customer added successfully",
                data: created,
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "Customer", "addCustomer");
    }
};

customerService.updateCustomer = async (body, id) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const customerData = await customerRepository.findCustomerById(tx, id);
            if (!customerData) {
                throw AppError.notFound("Customer not found");
            }

            if (Array.isArray(body.gstDetail)) {
                body.gstDetail = mapGstDetailForUpdate(body.gstDetail);
            }

            if (Array.isArray(body.contacts)) {
                body.contacts = mapContactsForUpdate(body.contacts);
            }

            if (Array.isArray(body.customerAddress)) {
                body.customerAddress = mapCustomerAddressForUpdate(body.customerAddress);
            }

            const updatedCustomer = await customerRepository.updateCustomer(tx, id, body);

            await syncLinkedUser({
                tx,
                linkField: "customerId",
                entityId: updatedCustomer.id,
                name: updatedCustomer.name,
                email: updatedCustomer.email,
                mobile: updatedCustomer.mobile,
                clientId: updatedCustomer.clientId,
                companyId: updatedCustomer.companyId,
                cityId: updatedCustomer.cityId,
                stateId: updatedCustomer.stateId,
                postalCodeId: updatedCustomer.postalCodeId,
            });

            return updatedCustomer;
        });
    } catch (err) {
        throw commonErrorHandler(err, "Customer", "updateCustomer");
    }
};

module.exports = customerService;

