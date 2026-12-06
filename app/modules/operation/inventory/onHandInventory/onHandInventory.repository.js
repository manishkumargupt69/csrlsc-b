const prisma = require("../../../../shared/prisma/prisma");

function countInventory(where) {
    return prisma.INV_OnHand_Header.count({ where });
}

function findInventoryRecords(where, skip, take, orderBy) {
    return prisma.INV_OnHand_Header.findMany({
        where,
        skip,
        take,
        include: {
            item: {
                select: {
                    id: true,
                    nameCode: true,
                    itemCode: true,
                    serialNumber: true,
                },
            },
            itemGroup: {
                select: {
                    id: true,
                    itemGroupName: true,
                },
            },
            itemSubGroup: {
                select: {
                    id: true,
                    itemSubGroupName: true,
                },
            },
            inventoryStatus: {
                select: {
                    id: true,
                    code: true,
                    description: true,
                },
            },
            stockStatus: {
                select: {
                    id: true,
                    code: true,
                    status: true,
                    description: true,
                },
            },
            location: {
                select: {
                    id: true,
                    branchName: true,
                    branchCode: true,
                },
            },
            store: {
                select: {
                    id: true,
                    storeName: true,
                },
            },
            onHandInventoryLot: {
                select: {
                    id: true,
                    lotNo: true,
                    qty: true,
                    rate: true,
                    totalValue: true,
                    createdAt: true,
                },
            },
        },
        orderBy,
    });
}

module.exports = {
    countInventory,
    findInventoryRecords,
};
