const tripSheetService = {};
const commonUtility = require("../../../../shared/helpers/commonUtility");
const prisma = require("../../../../shared/prisma/prisma");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const AppError = require('../../../../shared/errors/AppError');
const tripSheetRepository = require("./tripSheet.repository");

tripSheetService.checkOverlap = async ({ vehicleId, driverId, fromDate, toDate, excludeId }) => {
    if (fromDate > toDate) {
        throw AppError.badRequest("From Date cannot be greater than To Date");
    }

    const where = {
        AND: [
            {
                OR: [
                    { vehicleId },
                    { driverId },
                ],
            },
            {
                OR: [
                    {
                        toDate: null,
                        fromDate: { lte: toDate ?? fromDate },
                    },
                    {
                        fromDate: { lte: toDate ?? fromDate },
                        toDate: { gte: fromDate },
                    },
                ],
            },
        ],
    };

    if (excludeId) {
        where.AND.push({ id: { not: excludeId } });
    }

    const overlap = await tripSheetRepository.findOverlap(where);
    return !!overlap;
};

tripSheetService.addTripSheet = async (body) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const prefixType = await tripSheetRepository.findPrefixType(tx);
            if (!prefixType) {
                throw AppError.notFound("Prefix type for TripSheet not found");
            }

            const createdStatus = await tripSheetRepository.findCreatedStatus(tx);
            if (!createdStatus) {
                throw AppError.notFound("TripSheet status 'Created' not found");
            }

            const availableVehicleStatus = await tripSheetRepository.findAvailableVehicleStatus(tx);
            if (!availableVehicleStatus) throw AppError.notFound("Vehicle status 'Available' not found");

            body.tripSheetNumber = await commonUtility.generatePrefixNumber({
                typeId: prefixType.id,
                branchId: body.branchId,
                clientId: body.clientId,
                companyId: body.companyId,
                tx,
            });
            body.statusId = createdStatus.id;
            delete body.shipPointId;

            const overlap = await tripSheetService.checkOverlap({
                vehicleId: body.vehicleId,
                driverId: body.driverId,
                fromDate: body.fromDate,
                toDate: body.toDate,
            });

            if (overlap) {
                throw AppError.unprocessable("Selected driver or vehicle is already assigned to another trip sheet in this time range");
            }

            // ── Require previous trip sheet to be operationally closed before creating a new one ────────────
            if (body.vehicleId) {
                const openCount = await tripSheetRepository.countOpenOperationalTripSheets(tx, {
                    vehicleId: body.vehicleId,
                    clientId:  body.clientId,
                    companyId: body.companyId,
                });
                if (openCount >= 1) {
                    throw AppError.unprocessable(
                        "Cannot create new trip sheet — vehicle already has an operationally open trip sheet. Please operationally close the previous trip sheet first."
                    );
                }
            }

            const tripIds = body.tripIds || [];
            delete body.tripIds;

            const created = await tripSheetRepository.createTripSheet(tx, body);

            if (body.vehicleId) {
                const vehicleForLog = await tx.MST_FLT_Vehicle.findUnique({
                    where: { id: body.vehicleId },
                    select: { vehicleStatus: { select: { codeValue: true } } },
                });
                await commonUtility.logVehicleEvent(tx, {
                    vehicleId: body.vehicleId,
                    oldStatus: vehicleForLog?.vehicleStatus?.codeValue,
                    newStatus: 'Available',
                    remarks: `TripSheet created`,
                    createdBy: body.createdBy || null,
                    tripSheetId: created.id,
                    documentType: 'TripSheet',
                    documentNumber: created.tripSheetNumber,
                });
            }

            if (body.driverId && body.vehicleId) {
                const [driver, vehicle] = await Promise.all([
                    tx.MST_FLT_Driver.findUnique({
                        where: { id: body.driverId },
                        select: { id: true, name: true, code: true, mobile: true },
                    }),
                    tx.MST_FLT_Vehicle.findUnique({
                        where: { id: body.vehicleId },
                        select: { id: true, vehicleNumber: true },
                    }),
                ]);

                const driverData = {
                        assignedVehicleId: body.vehicleId,
                        assignedVehicleNumber: vehicle?.vehicleNumber || null,
                    };

                const vehicleData = {
                        currentDriverId: body.driverId,
                        currentDriverName: driver?.name || null,
                        currentDriverCode: driver?.code || null,
                        currentDriverMobile: driver?.mobile || null,
                        vehicleStatusId: availableVehicleStatus.id,
                    };

                await Promise.all([
                    tx.MST_FLT_Driver.update({ where: { id: body.driverId }, data: driverData }),
                    tx.MST_FLT_Vehicle.update({ where: { id: body.vehicleId }, data: vehicleData }),
                ]);
            } else if (body.vehicleId) {
                await tx.MST_FLT_Vehicle.update({
                    where: { id: body.vehicleId },
                    data: { vehicleStatusId: availableVehicleStatus.id },
                });
            }

            if (Array.isArray(tripIds) && tripIds.length > 0) {
                await tripSheetRepository.updateTripLinks(tx, tripIds, created.id);
            }

            return { message: "TripSheet created successfully", data: created };
        });
    } catch (err) {
        throw commonErrorHandler(err, "TripSheet", "addTripSheet");
    }
};

tripSheetService.updateTripSheet = async (body, id) => {
    return prisma.$transaction(async (tx) => {
        const linkedTrip = await tripSheetRepository.findLinkedTripsForTripSheet(tx, id);
        if (linkedTrip) {
            throw AppError.unprocessable(`TripSheet cannot be edited as trip ${linkedTrip.tripNumber || linkedTrip.id} is already linked to it`);
        }

        const overlap = await tripSheetService.checkOverlap({
            vehicleId: body.vehicleId,
            driverId: body.driverId,
            fromDate: body.fromDate,
            toDate: body.toDate,
            excludeId: id,
        });

        if (overlap) {
            throw AppError.unprocessable("Selected driver or vehicle is already assigned to another trip sheet in this time range");
        }

        const [existing, dnaVehicleStatus, availableVehicleStatus, availableDriverStatus] = await Promise.all([
            tripSheetRepository.findTripSheetById(tx, id),
            tripSheetRepository.findDNAVehicleStatus(tx),
            tripSheetRepository.findAvailableVehicleStatus(tx),
            tripSheetRepository.findAvailableDriverStatus(tx),
        ]);

        if (!dnaVehicleStatus) throw AppError.notFound("Vehicle status 'DNA' not found");
        if (!availableVehicleStatus) throw AppError.notFound("Vehicle status 'Available' not found");

        const vehicleChanged = body.vehicleId && existing.vehicleId && body.vehicleId !== existing.vehicleId;
        const driverChanged = body.driverId && existing.driverId && body.driverId !== existing.driverId;

        const tripIds = body.tripIds || [];
        delete body.tripIds;
        delete body.shipPointId;

        const updated = await tripSheetRepository.updateTripSheet(tx, id, body);

        if (vehicleChanged || driverChanged) {
            const [newDriver, newVehicle] = await Promise.all([
                body.driverId ? tx.MST_FLT_Driver.findUnique({
                    where: { id: body.driverId },
                    select: { id: true, name: true, code: true, mobile: true },
                }) : Promise.resolve(null),
                body.vehicleId ? tx.MST_FLT_Vehicle.findUnique({
                    where: { id: body.vehicleId },
                    select: { id: true, vehicleNumber: true, vehicleStatus: { select: { codeValue: true } } },
                }) : Promise.resolve(null),
            ]);

            const newVehicleCurrentStatus = newVehicle?.vehicleStatus?.codeValue || null;

            const ops = [];

            if (vehicleChanged) {
                // revert old vehicle to DNA
                ops.push(tx.MST_FLT_Vehicle.update({
                    where: { id: existing.vehicleId },
                    data: {
                        vehicleStatusId: dnaVehicleStatus.id,
                        currentDriverId: null,
                        currentDriverName: null,
                        currentDriverCode: null,
                        currentDriverMobile: null,
                    },
                }));
                ops.push(commonUtility.logVehicleEvent(tx, {
                    vehicleId: existing.vehicleId,
                    oldStatus: 'Available',
                    newStatus: 'DNA',
                    remarks: `Removed from TripSheet`,
                    createdBy: body.updateBy || null,
                    tripSheetId: id,
                    documentType: 'TripSheet',
                    documentNumber: updated.tripSheetNumber,
                }));
                // set new vehicle to Available
                ops.push(tx.MST_FLT_Vehicle.update({
                    where: { id: body.vehicleId },
                    data: {
                        vehicleStatusId: availableVehicleStatus.id,
                        currentDriverId: body.driverId || null,
                        currentDriverName: newDriver?.name || null,
                        currentDriverCode: newDriver?.code || null,
                        currentDriverMobile: newDriver?.mobile || null,
                    },
                }));
                ops.push(commonUtility.logVehicleEvent(tx, {
                    vehicleId: body.vehicleId,
                    oldStatus: newVehicleCurrentStatus,
                    newStatus: 'Available',
                    remarks: `Assigned to TripSheet`,
                    createdBy: body.updateBy || null,
                    tripSheetId: id,
                    documentType: 'TripSheet',
                    documentNumber: updated.tripSheetNumber,
                }));
            }

            if (driverChanged) {
                // revert old driver cross-reference
                ops.push(tx.MST_FLT_Driver.update({
                    where: { id: existing.driverId },
                    data: {
                        assignedVehicleId: null,
                        assignedVehicleNumber: null,
                    },
                }));
                // update new driver cross-reference
                ops.push(tx.MST_FLT_Driver.update({
                    where: { id: body.driverId },
                    data: {
                        assignedVehicleId: body.vehicleId || null,
                        assignedVehicleNumber: newVehicle?.vehicleNumber || null,
                    },
                }));
            }

            await Promise.all(ops);
        }

        if (Array.isArray(tripIds) && tripIds.length > 0) {
            await tripSheetRepository.updateTripLinks(tx, tripIds, id);
        }

        return { message: "TripSheet updated successfully", data: updated };
    });
};

tripSheetService.operationalClose = async (id, body = {}) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const targetId = id || body.id || body.tripSheetId;
            if (!targetId) throw AppError.badRequest("Trip sheet ID is required");

            const existing = await tx.FLT_TripSheet_Header.findUnique({
                where: { id: targetId },
                select: { id: true, clientId: true, operationalClosedAt: true, financialClosedAt: true },
            });
            if (!existing) throw AppError.notFound("Trip sheet not found");
            if (existing.operationalClosedAt) throw AppError.unprocessable("Trip sheet is already operationally closed");

            // Check if any linked trip inside this tripsheet is still open
            const openTrips = await tx.OPS_PE_TRIP_HEADER.findMany({
                where: {
                    tripSheetId: targetId,
                    status: {
                        codeValue: {
                            notIn: ["Closed", "Cancelled", "Completed"],
                        },
                    },
                },
                select: { id: true, tripNumber: true, status: { select: { codeValue: true } } },
            });

            if (openTrips.length > 0) {
                const openTripNumbers = openTrips.map((t) => t.tripNumber || t.id).join(", ");
                throw AppError.badRequest(
                    `Cannot operationally close trip sheet. All linked trips must be closed first. Open trip(s) found: ${openTripNumbers}`
                );
            }

            const status = await tripSheetRepository.findOperationalClosedStatus(tx);
            if (!status) {
                throw AppError.notFound("TripSheet status 'Operational Close' not found in General Codes");
            }

            const updated = await tx.FLT_TripSheet_Header.update({
                where: { id: targetId },
                data: {
                    statusId:             status.id,
                    operationalClosedAt:  new Date(),
                    updateBy:             body.updateBy || body.createdBy || "System",
                    updateAt:             new Date(),
                },
            });

            return { message: "Trip sheet operationally closed successfully", data: updated };
        });
    } catch (err) {
        throw commonErrorHandler(err, "TripSheet", "operationalClose");
    }
};

tripSheetService.financialClose = async (id, body = {}) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const targetId = id || body.id || body.tripSheetId;
            if (!targetId) throw AppError.badRequest("Trip sheet ID is required");

            const existing = await tx.FLT_TripSheet_Header.findUnique({
                where: { id: targetId },
                select: { id: true, clientId: true, operationalClosedAt: true, financialClosedAt: true },
            });
            if (!existing) throw AppError.notFound("Trip sheet not found");
            if (!existing.operationalClosedAt) throw AppError.unprocessable("Trip sheet must be operationally closed before financial close");
            if (existing.financialClosedAt) throw AppError.unprocessable("Trip sheet is already financially closed");

            const status = await tripSheetRepository.findFinancialClosedStatus(tx);
            if (!status) {
                throw AppError.notFound("TripSheet status 'Financial Close' not found in General Codes");
            }

            const updated = await tx.FLT_TripSheet_Header.update({
                where: { id: targetId },
                data: {
                    statusId:           status.id,
                    financialClosedAt:  new Date(),
                    updateBy:           body.updateBy || body.createdBy || "System",
                    updateAt:           new Date(),
                },
            });

            return { message: "Trip sheet financially closed successfully", data: updated };
        });
    } catch (err) {
        throw commonErrorHandler(err, "TripSheet", "financialClose");
    }
};

module.exports = tripSheetService;

