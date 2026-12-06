const vendorService = {};
const commonUtil = require("../../../../shared/helpers/commonUtil");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const commonUtility = require("../../../../shared/helpers/commonUtility");
const AppError = require('../../../../shared/errors/AppError');
const prisma = require("../../../../shared/prisma/prisma");
const vendorRepository = require("./vendor.repository");
const statusHandlerService = require("../../configuration/statusHandler/statusHandler.service");
const { shouldAutoCreateUser, createLinkedUser, syncLinkedUser } = require("../../../../shared/helpers/autoUserHelper");
const {
    generateApiKey,
    mapVendorBranches,
    mapBankDetails,
    mapVendorTypes,
    mapAssociatedBranches,
    mapVendorBranchesForUpdate,
    mapBankDetailsForUpdate,
    mapVendorTypesForUpdate,
    mapAssociatedBranchesForUpdate,
} = require("./vendor.mapper");

const VENDOR_STATUS_CODE_TYPE = "VendorStatus";
const VENDOR_SUBMITTED_STATUS = "Submitted";
const VENDOR_CREATED_STATUS = "Created";

async function resolveVendorStatusId(tx, codeValue) {
    const status = await vendorRepository.findStatus(tx, VENDOR_STATUS_CODE_TYPE, codeValue);
    if (!status) {
        throw AppError.notFound(`${codeValue} status not found`);
    }

    return status.id;
}

function extractAssociatedBranchReferences(body) {
    if (Array.isArray(body.associatedBranch)) {
        return body.associatedBranch;
    }

    if (Array.isArray(body.associatedBranches)) {
        return body.associatedBranches;
    }

    return null;
}

async function resolveAssociatedBranchIds(tx, branchRefs = [], existingAssociations = []) {
    const associationIdToBranchId = new Map(
        (existingAssociations || []).map((item) => [item.id, item.branchId]),
    );
    const resolvedBranchIds = branchRefs.map((item, index) => {
        if (typeof item === "string" && item.trim()) {
            return associationIdToBranchId.get(item) || item;
        }

        if (item && typeof item === "object") {
            if (typeof item.branchId === "string" && item.branchId.trim()) {
                return item.branchId;
            }

            if (typeof item.id === "string" && item.id.trim()) {
                return associationIdToBranchId.get(item.id) || item.id;
            }
        }

        throw AppError.badRequest(`associatedBranch[${index}] must contain a valid branch reference`);
    });

    const uniqueBranchIds = [...new Set(resolvedBranchIds)];
    if (uniqueBranchIds.length === 0) {
        return uniqueBranchIds;
    }

    const existingBranches = await vendorRepository.findBranchesByIds(tx, uniqueBranchIds);
    const existingBranchIds = new Set(existingBranches.map((branch) => branch.id));
    const invalidBranchIds = uniqueBranchIds.filter((branchId) => !existingBranchIds.has(branchId));

    if (invalidBranchIds.length > 0) {
        throw AppError.badRequest(`Invalid associatedBranch: ${invalidBranchIds.join(", ")}`);
    }

    return uniqueBranchIds;
}

async function normalizeAssociatedBranchPayload(tx, body, isUpdate = false, existingAssociations = []) {
    const branchRefs = extractAssociatedBranchReferences(body);

    if (!Array.isArray(branchRefs)) {
        return;
    }

    const branchIds = await resolveAssociatedBranchIds(tx, branchRefs, existingAssociations);

    body.associatedBranches = isUpdate
        ? mapAssociatedBranchesForUpdate(branchIds)
        : mapAssociatedBranches(branchIds);

    delete body.associatedBranch;
}

async function shouldAutoCreateVendorUser(clientId, companyId) {
    return shouldAutoCreateUser({
        clientId,
        companyId,
        moduleName: "Master Data",
        subModuleName: "Accounts",
        componentName: "Vendor Master",
    });
}

async function resolveAutoUserCompanyRole(tx, body) {
    const roleId = body.roleId;
    if (!roleId) {
        return {
            userCompany: [],
            defaultCompanyId: body.companyId || body.contextUser?.companyId || null,
            defaultBranchId: body.contextUser?.defaultBranchId || body.contextUser?.branchId || null,
            defaultRoleId: null,
        };
    }

    const targetRole = await tx.MST_GBL_Role.findFirst({
        where: { id: String(roleId), deleted: false },
        select: { id: true, roleName: true },
    });

    if (!targetRole) {
        throw AppError.badRequest(`Role '${roleId}' not found`);
    }

    const contextUser = body.contextUser || {};
    const companyId = body.companyId || contextUser.companyId;

    let userCompany = [];
    if (Array.isArray(contextUser.userCompany) && contextUser.userCompany.length > 0) {
        userCompany = contextUser.userCompany.map((comp) => ({
            companyId: comp.companyId,
            userRole: [targetRole.id],
            defaultRoleId: targetRole.id,
            userBranch: comp.userBranch || [],
            defaultBranchId: comp.defaultBranchId || null,
        }));
    } else {
        const defaultBranchId = contextUser.defaultBranchId || contextUser.branchId || null;
        userCompany = [
            {
                companyId: companyId,
                userRole: [targetRole.id],
                defaultRoleId: targetRole.id,
                userBranch: defaultBranchId ? [defaultBranchId] : [],
                defaultBranchId: defaultBranchId,
            },
        ];
    }

    return {
        userCompany,
        defaultCompanyId: contextUser.defaultCompanyId || companyId,
        defaultBranchId: contextUser.defaultBranchId || contextUser.branchId || null,
        defaultRoleId: targetRole.id,
    };
}

vendorService.addVendor = async (body, documentsMeta = [], files = []) => {
    try {
        if (body.autoCodeGenerated === false) {
            if (!body.code || !String(body.code).trim()) {
                throw AppError.badRequest("vendorCode is required when autoCodeGenerated is false");
            }
            body.code = String(body.code).trim();
        } else {
            body.code = await commonUtil.autoGenerateCode("MST_ACT_Vendor", "VEND-", "code", body.clientId, body.companyId);
            body.autoCodeGenerated = true;
        }

        body.nameCode = `${body.name} (${body.code})`;

        return prisma.$transaction(async (tx) => {
            const vendorData = await vendorRepository.findVendorByName(tx, body.name, body.clientId, body.companyId);
            if (vendorData) {
                throw AppError.badRequest("Vendor already exists");
            }

            body.vendorApiKey = generateApiKey(12);

            if (body.submit) {
                await statusHandlerService.validateNextStatusTransition({
                    documentType: "Vendor",
                    currentStatus: VENDOR_CREATED_STATUS,
                    nextStatus: VENDOR_SUBMITTED_STATUS,
                    clientId: body.clientId,
                    companyId: body.companyId,
                    tx,
                });
                body.statusId = await resolveVendorStatusId(tx, VENDOR_SUBMITTED_STATUS);
            } else {
                body.statusId = await resolveVendorStatusId(tx, VENDOR_CREATED_STATUS);
            }

            if (Array.isArray(body.vendorBranches)) {
                body.vendorBranches = mapVendorBranches(body.vendorBranches);
            }

            if (Array.isArray(body.bankDetails)) {
                body.bankDetails = mapBankDetails(body.bankDetails);
            }

            if (Array.isArray(body.vendorTypes)) {
                body.vendorTypes = mapVendorTypes(body.vendorTypes);
            }

            await normalizeAssociatedBranchPayload(tx, body, false);

            const { contextUser, ...cleanBody } = body;

            const autoCreateUser = await shouldAutoCreateVendorUser(body.clientId, body.companyId);
            const created = await vendorRepository.createVendor(tx, cleanBody);

            if (autoCreateUser) {
                const autoUserConfig = await resolveAutoUserCompanyRole(tx, body);
                await createLinkedUser({
                    tx,
                    entityType: "VENDOR",
                    linkField: "vendorId",
                    entityId: created.id,
                    name: created.name,
                    email: created.email,
                    mobile: created.mobile,
                    cityId: created.cityId || null,
                    stateId: created.stateId || null,
                    postalCodeId: created.postalCodeId || null,
                    clientId: created.clientId,
                    companyId: created.companyId,
                    createdBy: created.createdBy,
                    createdById: created.createdById,
                    userCompany: autoUserConfig.userCompany,
                    defaultCompanyId: autoUserConfig.defaultCompanyId,
                    defaultBranchId: autoUserConfig.defaultBranchId,
                    defaultRoleId: autoUserConfig.defaultRoleId,
                });
            }

            if (body.submit) {
                await commonUtility.generateApprovalFlow({
                    documentTypeName: "Vendor",
                    documentDate: new Date(),
                    amount: 0,
                    documentId: created.id,
                    clientId: body.clientId,
                    createdById: body.createdById,
                    createdByRole: body.createdByRole,
                    companyId: body.companyId,
                    branchId: body.branchId,
                    tx,
                });
            }

            return {
                message: "Vendor created successfully",
                data: created,
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "Vendor", "addVendor");
    }
};

vendorService.updateVendor = async (body, id) => {
    try {
        return prisma.$transaction(async (tx) => {
            const vendorData = await vendorRepository.findVendorById(tx, id);
            if (!vendorData) {
                throw AppError.notFound("Vendor not found");
            }

            if (body.submit === true) {
                body.statusId = await resolveVendorStatusId(tx, VENDOR_SUBMITTED_STATUS);
            }

            const finalStatus = await commonUtility.getFinalStatusId(
                tx,
                vendorData.statusId,
                body.submit,
                body.statusId,
                {
                    allowedUpdateInApproval: true,
                    codeType: VENDOR_STATUS_CODE_TYPE,
                },
            );

            if (finalStatus && finalStatus !== vendorData.statusId) {
                await statusHandlerService.validateNextStatusTransition({
                    documentType: "Vendor",
                    currentStatus: vendorData.statusId,
                    nextStatus: finalStatus,
                    clientId: vendorData.clientId,
                    companyId: body.companyId || vendorData.companyId,
                    tx,
                });
            }

            if (body.clientId !== vendorData.clientId) {
                throw AppError.forbidden("You are not authorized to update this Record. Please contact your admin.");
            }

            body.nameCode = `${body.name} (${vendorData.code})`;

            if (Array.isArray(body.vendorBranches)) {
                body.vendorBranches = mapVendorBranchesForUpdate(body.vendorBranches);
            }

            if (Array.isArray(body.bankDetails)) {
                body.bankDetails = mapBankDetailsForUpdate(body.bankDetails);
            }

            if (Array.isArray(body.vendorTypes)) {
                body.vendorTypes = mapVendorTypesForUpdate(body.vendorTypes);
            }

            await normalizeAssociatedBranchPayload(tx, body, true, vendorData.associatedBranches);

            const { contextUser, ...cleanBody } = body;

            const updated = await vendorRepository.updateVendor(tx, id, {
                ...cleanBody,
                statusId: finalStatus,
            });

            const autoUserConfig = await resolveAutoUserCompanyRole(tx, body);

            await syncLinkedUser({
                tx,
                linkField: "vendorId",
                entityId: updated.id,
                name: updated.name,
                email: updated.email,
                mobile: updated.mobile,
                clientId: updated.clientId,
                companyId: updated.companyId,
                cityId: updated.cityId,
                stateId: updated.stateId,
                postalCodeId: updated.postalCodeId,
                userCompany: autoUserConfig.userCompany,
                defaultRoleId: autoUserConfig.defaultRoleId,
            });

            if (body.submit) {
                await commonUtility.generateApprovalFlow({
                    documentTypeName: "Vendor",
                    documentDate: new Date(),
                    amount: 0,
                    documentId: id,
                    clientId: vendorData.clientId,
                    createdById: vendorData.createdById,
                    createdByRole: vendorData.createdByRole,
                    companyId: body.companyId,
                    branchId: body.branchId,
                    tx,
                });
            }

            return {
                message: "Vendor updated successfully",
                data: updated,
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "Vendor", "updateVendor");
    }
};

module.exports = vendorService;

