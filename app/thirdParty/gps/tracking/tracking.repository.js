const prisma = require("../../../shared/prisma/prisma");

function findLiveVehicles(clientId, filters = {}) {
    const { vehicleNumber, segment, fleetTraffic, gpsStatus, vehicleStatus } = filters;

    return prisma.GPS_Vehicle_Current_Status.findMany({
        where: {
            clientId,
            ...(vehicleNumber && { vehicleNumber: { contains: vehicleNumber, mode: "insensitive" } }),
            ...(segment && { segment }),
            ...(fleetTraffic && { fleetTraffic }),
            ...(gpsStatus && { gpsStatus }),
            ...(vehicleStatus && { vehicleStatus }),
        },
    });
}

function findVehicleCurrentStatus(clientId, vehicleNumber) {
    return prisma.GPS_Vehicle_Current_Status.findUnique({
        where: { clientId_vehicleNumber: { clientId, vehicleNumber } },
    });
}

function findHistory(clientId, vehicleNumber, startDate, endDate) {
    return prisma.GPSData.findMany({
        where: {
            clientId,
            vehicleNumber,
            trackingTime: { gte: new Date(startDate), lte: new Date(endDate) },
            latitude: { not: null },
            longitude: { not: null },
        },
        orderBy: { trackingTime: "asc" },
        select: {
            latitude: true,
            longitude: true,
            speed: true,
            address: true,
            vehicleStatus: true,
            trackingTime: true,
            odometer: true,
        },
    });
}

function findTripById(tripId) {
    return prisma.OPS_PE_TRIP_HEADER.findUnique({
        where: { id: tripId },
        select: {
            id: true,
            tripNumber: true,
            source: true,
            destination: true,
            startDate: true,
            endDate: true,
            vehicleNumber: true,
            driverName: true,
            driverContact: true,
            driverCode: true,
            status: { select: { codeValue: true } },
            vehicle: { select: { vehicleNumber: true } },
        },
    });
}

module.exports = {
    findLiveVehicles,
    findVehicleCurrentStatus,
    findHistory,
    findTripById,
};
