const defaultPrisma = require('../../../../shared/prisma/prisma');

function createShipper(txOrPrisma, data) {
    const client = txOrPrisma || defaultPrisma;
    return client.MST_GBL_Shipper.create({
        data
    });
}

function findShipperById(txOrPrisma, id) {
    const client = txOrPrisma || defaultPrisma;
    return client.MST_GBL_Shipper.findFirst({
        where: { id, deleted: false }
    });
}

function findShippersByIds(txOrPrisma, ids) {
    const client = txOrPrisma || defaultPrisma;
    return client.MST_GBL_Shipper.findMany({
        where: { id: { in: ids }, deleted: false }
    });
}

function updateShipper(txOrPrisma, id, data) {
    const client = txOrPrisma || defaultPrisma;
    return client.MST_GBL_Shipper.update({
        where: { id },
        data
    });
}

function softDeleteShipper(txOrPrisma, idOrIds, user) {
    const client = txOrPrisma || defaultPrisma;
    const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
    return client.MST_GBL_Shipper.updateMany({
        where: { id: { in: ids }, deleted: false },
        data: {
            deleted: true,
            deletedAt: new Date(),
            deletedBy: user?.name || user?.userName || user?.id || user?.userId || 'Super Admin',
            isActive: false,
        },
    });
}

const DEFAULT_INCLUDE = {
    shipperType: { select: { id: true, codeValue: true, description: true } },
    domain: { select: { id: true, codeValue: true, description: true } },
    country: { select: { id: true, nameCode: true, phoneCode: true } },
    state: { select: { id: true, nameCode: true, countryId: true } },
    city: { select: { id: true, name: true, stateId: true } },
    postalCode: { select: { id: true, code: true, cityId: true } },
    services: {
        include: {
            service: { select: { id: true, nameCode: true } },
            subServices: {
                include: {
                    subService: { select: { id: true, name: true } },
                },
            },
        },
    },
    contacts: {
        include: {
            role: { select: { id: true, codeValue: true, description: true } },
        },
    },
};

module.exports = {
    DEFAULT_INCLUDE,
    createShipper,
    findShipperById,
    findShippersByIds,
    updateShipper,
    softDeleteShipper,
    softDeleteShippers: softDeleteShipper,
};

