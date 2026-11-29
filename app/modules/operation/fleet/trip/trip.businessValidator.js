'use strict';

const commonUtility = require('../../../../shared/helpers/commonUtility');

function isBlank(value) {
    return value === undefined || value === null || value === '';
}

function normalizeKey(value) {
    return isBlank(value) ? null : String(value).trim().toLowerCase();
}

function collectKeys(rows, field) {
    return Array.from(new Set(
        (rows || [])
            .map((row) => (row?.data ? row.data[field] : row[field]))
            .filter((value) => !isBlank(value))
            .map((v) => String(v).trim())
    ));
}

const VALID_MODES = new Set(['ROAD', 'AIR', 'SEA', 'RAIL']);
const VALID_LOAD_STATUSES = new Set(['EMPTY', 'LOADED']);
const VALID_OWNERSHIP_TYPES = new Set(['OWN', 'MARKET', 'DEDICATED', 'ASSOCIATE', 'CONTRACTED']);
const VALID_LEG_BEHAVIORS = new Set(['PD', 'LINEHAUL', 'PICKUP', 'DELIVERY']);

async function buildTripBusinessCache(rows, context, prisma) {
    const clientId = context.clientId != null ? Number(context.clientId) : undefined;
    const companyId = context.companyId ? String(context.companyId) : undefined;
    const clientWhere = clientId === 1000
        ? { clientId: 1000 }
        : { clientId: { in: [clientId, 1000] } };

    const tripNumbers = collectKeys(rows, 'tripNumber');
    const vehicleIds = collectKeys(rows, 'vehicleId');
    const driverIds = collectKeys(rows, 'driverId');
    const customerIds = collectKeys(rows, 'customerId');

    const [
        existingTrips,
        tripStatuses,
        tripPrefixType,
        vehicles,
        drivers,
        customers
    ] = await Promise.all([
        tripNumbers.length
            ? prisma.OPS_PE_TRIP_HEADER.findMany({
                where: {
                    tripNumber: { in: tripNumbers },
                    ...(companyId ? { companyId } : {}),
                    ...(clientId ? { clientId } : {})
                },
                select: { id: true, tripNumber: true }
            })
            : [],
        prisma.MST_GBL_GeneralCode.findMany({
            where: {
                codeType: 'TripStatus',
                deleted: false,
                ...clientWhere
            },
            select: { id: true, codeValue: true }
        }),
        prisma.MST_GBL_GeneralCode.findFirst({
            where: {
                codeType: 'DocumentType',
                codeValue: { equals: 'Trip', mode: 'insensitive' },
                deleted: false
            },
            select: { id: true, codeValue: true }
        }),
        vehicleIds.length
            ? prisma.MST_FLT_Vehicle.findMany({
                where: {
                    id: { in: vehicleIds },
                    deleted: false,
                    ...clientWhere
                },
                select: { id: true, vehicleNumber: true, vehicleTypeId: true, ownershipType: true }
            })
            : [],
        driverIds.length
            ? prisma.MST_FLT_Driver.findMany({
                where: {
                    id: { in: driverIds },
                    deleted: false,
                    ...clientWhere
                },
                select: { id: true, name: true, mobile: true, code: true, nameCode: true }
            })
            : [],
        customerIds.length
            ? prisma.MST_CC_Customer.findMany({
                where: {
                    id: { in: customerIds },
                    deleted: false,
                    ...clientWhere
                },
                select: { id: true, name: true, code: true, nameCode: true }
            })
            : []
    ]);

    const existingTripNumberSet = new Set(
        existingTrips.map((t) => normalizeKey(t.tripNumber)).filter(Boolean)
    );

    const statusMap = new Map();
    tripStatuses.forEach((st) => {
        if (st.codeValue) {
            statusMap.set(st.codeValue.trim().toLowerCase(), st);
        }
    });

    const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
    const driverById = new Map(drivers.map((d) => [d.id, d]));
    const customerById = new Map(customers.map((c) => [c.id, c]));

    return {
        existingTripNumberSet,
        statusMap,
        tripPrefixType,
        vehicleById,
        driverById,
        customerById
    };
}

function resolveTripStatus(payload, statusMap) {
    if (payload.status) {
        const explicit = statusMap.get(normalizeKey(payload.status));
        if (explicit) return explicit;
    }
    if (payload.endDate) {
        return statusMap.get('closed') || statusMap.get('ended') || statusMap.get('complete') || null;
    }
    if (payload.startDate) {
        return statusMap.get('started') || statusMap.get('released') || null;
    }
    return statusMap.get('created') || statusMap.get('planned') || null;
}

async function validateTripBusinessRows(rows, context = {}, prisma) {
    const results = [];
    if (!Array.isArray(rows) || !rows.length) return results;

    const cache = await buildTripBusinessCache(rows, context, prisma);
    const seenTripNumbers = new Set();

    for (const row of rows) {
        const rowData = row.data ? { ...row.data } : { ...row };
        const errors = [];
        const payload = { ...rowData };

        // 1. Mandatory structural fields
        if (isBlank(payload.source)) {
            errors.push('Source is required');
        }
        if (isBlank(payload.destination)) {
            errors.push('Destination is required');
        }
        if (isBlank(payload.routeName)) {
            errors.push('Route Name is required');
        }

        // 2. Vehicle & Vehicle Type resolution
        const resolvedVehicle = payload.vehicleId ? cache.vehicleById.get(payload.vehicleId) : null;
        if (!payload.vehicleTypeId && resolvedVehicle?.vehicleTypeId) {
            payload.vehicleTypeId = resolvedVehicle.vehicleTypeId;
        }
        if (isBlank(payload.vehicleTypeId)) {
            errors.push('Vehicle Type is required');
        }

        // 3. Mode validation
        let mode = payload.mode ? String(payload.mode).trim() : 'Road';
        if (!VALID_MODES.has(mode.toUpperCase())) {
            errors.push(`Invalid Mode "${payload.mode}". Allowed: Road, Air, Sea, Rail`);
        } else {
            payload.mode = mode.charAt(0).toUpperCase() + mode.slice(1).toLowerCase();
        }

        // 4. Load Status validation
        let loadStatus = payload.loadStatus ? String(payload.loadStatus).trim().toUpperCase() : 'EMPTY';
        if (!VALID_LOAD_STATUSES.has(loadStatus)) {
            errors.push(`Invalid Load Status "${payload.loadStatus}". Allowed: EMPTY, LOADED`);
        } else {
            payload.loadStatus = loadStatus;
        }

        // 5. Ownership Type validation
        let ownership = payload.ownershipType ? String(payload.ownershipType).trim() : null;
        if (ownership) {
            const norm = ownership.toUpperCase();
            if (!VALID_OWNERSHIP_TYPES.has(norm)) {
                errors.push(`Invalid Ownership Type "${payload.ownershipType}". Allowed: Own, Market, Dedicated, Associate, Contracted`);
            } else {
                payload.ownershipType = norm.charAt(0) + norm.slice(1).toLowerCase();
            }
        } else if (resolvedVehicle?.ownershipType) {
            payload.ownershipType = resolvedVehicle.ownershipType;
        } else {
            payload.ownershipType = 'Own';
        }

        // 6. Leg Behavior validation
        if (payload.legBehavior) {
            const rawBehaviors = String(payload.legBehavior).split(',').map((s) => s.trim()).filter(Boolean);
            const valid = rawBehaviors.every((b) => VALID_LEG_BEHAVIORS.has(b.toUpperCase()));
            if (!valid) {
                errors.push(`Invalid Leg Behavior "${payload.legBehavior}". Allowed: PD, Linehaul, Pickup, Delivery`);
            } else {
                payload.legBehavior = rawBehaviors.map((b) => b.toUpperCase()).join(',');
            }
        }

        // 7. Dates range check
        let startDate = null;
        let endDate = null;
        if (!isBlank(payload.startDate)) {
            startDate = new Date(payload.startDate);
            if (Number.isNaN(startDate.getTime())) {
                errors.push('Start Date must be a valid date');
                startDate = null;
            }
        }
        if (!isBlank(payload.endDate)) {
            endDate = new Date(payload.endDate);
            if (Number.isNaN(endDate.getTime())) {
                errors.push('End Date must be a valid date');
                endDate = null;
            }
        }
        if (startDate && endDate && startDate > endDate) {
            errors.push('Start Date cannot be greater than End Date');
        }

        // 8. Numeric fields
        if (payload.routeKm !== undefined && payload.routeKm !== null && payload.routeKm !== '') {
            const km = Number(payload.routeKm);
            if (Number.isNaN(km) || km < 0) {
                errors.push('Route Km must be a non-negative number');
            } else {
                payload.routeKm = km;
            }
        } else {
            payload.routeKm = 0;
        }

        // 9. Resolved resources
        const resolvedDriver = payload.driverId ? cache.driverById.get(payload.driverId) : null;
        const resolvedCustomer = payload.customerId ? cache.customerById.get(payload.customerId) : null;

        // 10. Status resolution
        const resolvedStatus = resolveTripStatus(payload, cache.statusMap);
        if (!resolvedStatus) {
            errors.push("TripStatus 'Created' or 'Planned' not found in GeneralCode master");
        } else {
            payload.statusId = resolvedStatus.id;
            payload.previousStatus = resolvedStatus.codeValue;
        }

        // 11. Trip Number resolution / sequential prefix generation
        let tripNumber = payload.tripNumber ? String(payload.tripNumber).trim() : null;
        if (tripNumber) {
            const norm = normalizeKey(tripNumber);
            if (cache.existingTripNumberSet.has(norm)) {
                errors.push(`Trip Number "${tripNumber}" already exists in the system.`);
            } else if (seenTripNumbers.has(norm)) {
                errors.push(`Trip Number "${tripNumber}" is duplicated within this upload file.`);
            } else {
                seenTripNumbers.add(norm);
                payload.tripNumber = tripNumber;
            }
        } else if (errors.length === 0) {
            if (cache.tripPrefixType) {
                try {
                    payload.tripNumber = await commonUtility.generatePrefixNumber({
                        typeId: cache.tripPrefixType.id,
                        branchId: payload.branchId,
                        clientId: context.clientId,
                        companyId: context.companyId,
                        tx: prisma
                    });
                } catch (_) {
                    payload.tripNumber = `TRIP-${Date.now().toString().slice(-6)}-${String(row.rowIndex || 1).padStart(3, '0')}`;
                }
            } else {
                payload.tripNumber = `TRIP-${Date.now().toString().slice(-6)}-${String(row.rowIndex || 1).padStart(3, '0')}`;
            }
            if (payload.tripNumber) {
                seenTripNumbers.add(normalizeKey(payload.tripNumber));
            }
        }

        // 12. Build proceedData for write
        let proceedData = null;
        if (errors.length === 0) {
            proceedData = {
                tripNumber: payload.tripNumber,
                source: payload.source,
                destination: payload.destination,
                via: payload.via || null,
                routeName: payload.routeName,
                routeKm: payload.routeKm || 0,
                vehicleTypeId: payload.vehicleTypeId,
                vehicleId: payload.vehicleId || null,
                vehicleNumber: resolvedVehicle?.vehicleNumber || payload.vehicleNumber || null,
                driverId: payload.driverId || null,
                driverName: resolvedDriver?.name || payload.driverName || null,
                driverContact: resolvedDriver?.mobile || payload.driverContact || null,
                driverCode: resolvedDriver?.code || null,
                branchId: payload.branchId || null,
                customerId: payload.customerId || null,
                customerName: resolvedCustomer?.name || payload.customerName || null,
                vendorId: payload.vendorId || null,
                mode: payload.mode || 'Road',
                loadStatus: payload.loadStatus || 'EMPTY',
                ownershipType: payload.ownershipType || 'Own',
                legBehavior: payload.legBehavior || null,
                startDate: startDate || null,
                tripPlanStartDate: payload.tripPlanStartDate ? new Date(payload.tripPlanStartDate) : null,
                endDate: endDate || null,
                totalWeight: payload.totalWeight != null ? Number(payload.totalWeight) : 0,
                totalVolume: payload.totalVolume != null ? Number(payload.totalVolume) : 0,
                statusId: payload.statusId,
                previousStatus: payload.previousStatus || 'Created',
                entrySource: 'BULKUPLOAD',
                clientId: context.clientId != null ? Number(context.clientId) : 1000,
                companyId: context.companyId || null,
                createdBy: context.createdBy || 'System',
                createdById: context.createdById || 'system',
                createdByRole: context.createdByRole || 'Admin'
            };

            if (row.data) {
                row.data.tripNumber = payload.tripNumber;
                row.data.statusId = payload.statusId;
                row.data.status = payload.previousStatus;
            }
        }

        results.push({
            rowIndex: row.rowIndex,
            errors,
            proceedData
        });
    }

    return results;
}

module.exports = {
    validateTripBusinessRows,
    buildTripBusinessCache
};
