const prisma = require("../../../../shared/prisma/prisma");

function findOverlap(where) {
    return prisma.FLT_TripSheet_Header.findFirst({ where });
}

function findPrefixType(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "DocumentType", codeValue: "TripSheet" },
    });
}

function findCreatedStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "TripSheetStatus", codeValue: "Created" },
    });
}

function createTripSheet(tx, data) {
    return tx.FLT_TripSheet_Header.create({ data });
}

function updateTripLinks(tx, tripIds, tripSheetId) {
    return tx.OPS_PE_TRIP_HEADER.updateMany({
        where: { id: { in: tripIds } },
        data: { tripSheetId },
    });
}

function updateTripSheet(tx, id, data) {
    return tx.FLT_TripSheet_Header.update({ where: { id }, data });
}

function findScheduledDriverStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "DriverStatus", codeValue: "Scheduled" },
    });
}

function findScheduledVehicleStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "VehicleStatus", codeValue: "Scheduled" },
    });
}

function findAvailableDriverStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "DriverStatus", codeValue: "Available" },
    });
}

function findAvailableVehicleStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "VehicleStatus", codeValue: "Available" },
    });
}

function findTripSheetById(tx, id) {
    return tx.FLT_TripSheet_Header.findUnique({
        where: { id },
        select: { vehicleId: true, driverId: true },
    });
}

function findAlreadyLinkedTrips(tx, tripIds, excludeTripSheetId) {
    const where = {
        id: { in: tripIds },
        tripSheetId: { not: null },
    };
    if (excludeTripSheetId) {
        where.tripSheetId = { not: excludeTripSheetId };
    }
    return tx.OPS_PE_TRIP_HEADER.findFirst({ where, select: { id: true, tripNumber: true } });
}

function findLinkedTripsForTripSheet(tx, tripSheetId) {
    return tx.OPS_PE_TRIP_HEADER.findFirst({
        where: { tripSheetId },
        select: { id: true, tripNumber: true },
    });
}

function findInProgressTripSheetStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "TripSheetStatus", codeValue: "InProgress" },
    });
}

function countLinkedTrips(tx, tripSheetId) {
    return tx.OPS_PE_TRIP_HEADER.count({ where: { tripSheetId } });
}

function findDNAVehicleStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "VehicleStatus", codeValue: "DNA" },
    });
}

function findInTripVehicleStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: { codeType: "VehicleStatus", codeValue: "In Trip" },
    });
}

function findOperationalClosedStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: {
            codeType: "TripSheetStatus",
            OR: [
                { codeValue: { equals: "Operational Closed", mode: "insensitive" } },
                { codeValue: { equals: "OperationalClose", mode: "insensitive" } },
                { codeValue: { equals: "Operational Close", mode: "insensitive" } },
            ],
            deleted: false,
        },
    });
}

function findFinancialClosedStatus(tx) {
    return tx.MST_GBL_GeneralCode.findFirst({
        where: {
            codeType: "TripSheetStatus",
            OR: [
                { codeValue: { equals: "Financial Closed", mode: "insensitive" } },
                { codeValue: { equals: "FinancialClose", mode: "insensitive" } },
                { codeValue: { equals: "Financial Close", mode: "insensitive" } },
            ],
            deleted: false,
        },
    });
}

// Count trip sheets for this vehicle that are operationally open (no operational close)
function countOpenOperationalTripSheets(tx, { vehicleId, clientId, companyId, excludeId }) {
    const where = {
        vehicleId,
        clientId,
        companyId,
        operationalClosedAt: null,
    };
    if (excludeId) where.id = { not: excludeId };
    return tx.FLT_TripSheet_Header.count({ where });
}

module.exports = {
    findOverlap,
    findPrefixType,
    findCreatedStatus,
    createTripSheet,
    updateTripLinks,
    updateTripSheet,
    findScheduledDriverStatus,
    findScheduledVehicleStatus,
    findAvailableDriverStatus,
    findAvailableVehicleStatus,
    findDNAVehicleStatus,
    findInTripVehicleStatus,
    findTripSheetById,
    findAlreadyLinkedTrips,
    findLinkedTripsForTripSheet,
    findInProgressTripSheetStatus,
    countLinkedTrips,
    findOperationalClosedStatus,
    findFinancialClosedStatus,
    countOpenOperationalTripSheets,
};
