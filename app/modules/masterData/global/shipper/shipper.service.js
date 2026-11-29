const defaultPrisma = require('../../../../shared/prisma/prisma');
const AppError = require('../../../../shared/errors/AppError');
const shipperRepository = require('./shipper.repository');
const {
    validateAddShipperPayload,
    validateUpdateShipperPayload,
    validateMasterReferences,
} = require('./shipper.validator');
const {
    mapContactsForCreate,
    mapContactsForUpdate,
    mapServicesForCreate,
    normalizeShipperPayload,
} = require('./shipper.mapper');

const shipperService = {};

shipperService.addShipper = async (body, user, prismaClient = defaultPrisma) => {
    validateAddShipperPayload(body);
    normalizeShipperPayload(body);
    await validateMasterReferences(body, prismaClient);

    const client = prismaClient || defaultPrisma;

    return await client.$transaction(async (tx) => {
        const createData = {
            companyName: body.companyName.trim(),
            cin: body.cin ? body.cin.trim() : null,
            shipperTypeId: body.shipperTypeId || null,
            address: body.address ? body.address.trim() : null,
            countryId: body.countryId || null,
            stateId: body.stateId || null,
            cityId: body.cityId || null,
            postalCodeId: body.postalCodeId || null,
            expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
            domainId: body.domainId || null,
            isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
            clientId: body.clientId || 1000,
            companyId: body.companyId || null,
            createdBy: user?.name || user?.userName || 'Super Admin',
            createdById: user?.id || user?.userId || null,
            createdByRole: user?.role || 'Super Admin',
        };

        const contactsData = mapContactsForCreate(body.contacts);
        if (contactsData) {
            createData.contacts = contactsData;
        }

        const servicesData = mapServicesForCreate(body.services);
        if (servicesData) {
            createData.services = servicesData;
        }

        const created = await shipperRepository.createShipper(tx, createData);

        return {
            message: 'Shipper created successfully',
            data: created,
        };
    });
};

shipperService.updateShipper = async (id, body, user, prismaClient = defaultPrisma) => {
    const client = prismaClient || defaultPrisma;

    const existing = await shipperRepository.findShipperById(client, id);
    if (!existing) {
        throw AppError.notFound('Shipper not found');
    }

    validateUpdateShipperPayload(body);
    normalizeShipperPayload(body);
    await validateMasterReferences(body, client);

    return await client.$transaction(async (tx) => {
        const updateData = {
            updateBy: user?.id || user?.userId || null,
            updateAt: new Date(),
        };

        if (body.companyName !== undefined) updateData.companyName = body.companyName.trim();
        if (body.cin !== undefined) updateData.cin = body.cin ? body.cin.trim() : null;
        if (body.shipperTypeId !== undefined) updateData.shipperTypeId = body.shipperTypeId || null;
        if (body.address !== undefined) updateData.address = body.address ? body.address.trim() : null;
        if (body.countryId !== undefined) updateData.countryId = body.countryId || null;
        if (body.stateId !== undefined) updateData.stateId = body.stateId || null;
        if (body.cityId !== undefined) updateData.cityId = body.cityId || null;
        if (body.postalCodeId !== undefined) updateData.postalCodeId = body.postalCodeId || null;
        if (body.expiryDate !== undefined) {
            updateData.expiryDate = body.expiryDate ? new Date(body.expiryDate) : null;
        }
        if (body.domainId !== undefined) updateData.domainId = body.domainId || null;
        if (body.isActive !== undefined) updateData.isActive = Boolean(body.isActive);
        if (body.companyId !== undefined) updateData.companyId = body.companyId || null;

        if (body.services !== undefined) {
            const existingServices = await tx.MST_GBL_Shipper_Service.findMany({
                where: { shipperId: id },
                select: { id: true },
            });
            const existingServiceIds = existingServices.map((s) => s.id);
            if (existingServiceIds.length > 0) {
                await tx.MST_GBL_Shipper_Service_Sub_Service.deleteMany({
                    where: { shipperServiceId: { in: existingServiceIds } },
                });
                await tx.MST_GBL_Shipper_Service.deleteMany({
                    where: { shipperId: id },
                });
            }
            const mappedServices = mapServicesForCreate(body.services);
            if (mappedServices) {
                updateData.services = mappedServices;
            }
        }

        if (body.contacts !== undefined) {
            updateData.contacts = mapContactsForUpdate(body.contacts);
        }

        const updated = await shipperRepository.updateShipper(tx, id, updateData);

        return {
            message: 'Shipper updated successfully',
            data: updated,
        };
    });
};

shipperService.deleteShipper = async (idOrIds, user, prismaClient = defaultPrisma) => {
    const client = prismaClient || defaultPrisma;

    const ids = (Array.isArray(idOrIds) ? idOrIds : [idOrIds])
        .map(id => typeof id === 'string' ? id.trim() : id)
        .filter(id => id !== undefined && id !== null && String(id).trim() !== '');

    if (ids.length === 0) {
        throw AppError.badRequest('Shipper id is required');
    }

    const existing = await shipperRepository.findShippersByIds(client, ids);
    if (!existing || existing.length === 0) {
        throw AppError.notFound('Shipper not found');
    }

    const validIds = existing.map(item => item.id);
    await shipperRepository.softDeleteShipper(client, validIds, user);

    return {
        message: 'Shipper deleted successfully',
    };
};

module.exports = shipperService;
