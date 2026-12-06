const prisma = require("../../../../shared/prisma/prisma");

function findVendorByName(tx, name, clientId, companyId) {
    return tx.MST_ACT_Vendor.findFirst({
        where: {
            name,
            clientId,
            companyId,
        },
    });
}

function findStatus(tx, codeType, codeValue) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType, codeValue },
    });
}

function createVendor(tx, data) {
    return tx.MST_ACT_Vendor.create({
        data,
    });
}

function findVendorById(tx, id) {
    return tx.MST_ACT_Vendor.findUnique({
        where: { id },
        include: {
            associatedBranches: {
                select: {
                    id: true,
                    branchId: true,
                },
            },
        },
    });
}

function updateVendor(tx, id, data) {
    return tx.MST_ACT_Vendor.update({
        where: { id },
        data,
    });
}

function findUserByEmail(tx, email) {
    return tx.MST_ADM_User.findFirst({
        where: { email },
    });
}

function findUserByVendorId(tx, vendorId) {
    return tx.MST_ADM_User.findFirst({
        where: {
            userVendor: {
                some: {
                    vendorId,
                },
            },
        },
    });
}

function updateUser(tx, id, data) {
    return tx.MST_ADM_User.update({
        where: { id },
        data,
    });
}

function findBranchesByIds(tx, ids = []) {
    return tx.MST_ADM_Branch.findMany({
        where: {
            id: { in: ids },
        },
        select: { id: true },
    });
}

module.exports = {
    findVendorByName,
    findStatus,
    createVendor,
    findVendorById,
    updateVendor,
    findUserByEmail,
    findUserByVendorId,
    updateUser,
    findBranchesByIds,
};
