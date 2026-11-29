const router = require("express").Router();
const { requestHandler } = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");
const { printTrip } = require('./trip.print');
const AppError = require("../../../../shared/errors/AppError");
const { uploadImage } = require("../../../../shared/files/multerUploader");
const commonUtility = require("../../../../shared/helpers/commonUtility");
const tripService = require("./trip.service");
const { mapTripResponsePayload } = require("./trip.mapper");
const {
    validateAllocateTripPayload,
    validateFetchTripJobsPayload,
    validateUpdateTripPayload,
    validateAllocateResourcesPayload,
    validateAddTripEventPayload,
    validateStartDatePayload,
    validateEndDatePayload,
    validateCancelTripPayload,
    validateRouteSegmentEventPayload,
} = require("./trip.validator");
const {
    fetchAllData,
    fetchById,
} = require("../../../../shared/helpers/masterCreator")({ table: "OPS_PE_TRIP_HEADER" });

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);

const withTripResponseMapping = (handler) => async (req, res, next) => (
    mapTripResponsePayload(await handler(req, res, next))
);

const parseJsonField = (value, fieldName) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string") return value;

    try {
        return JSON.parse(value);
    } catch (error) {
        throw AppError.badRequest(`${fieldName} must be valid JSON`);
    }
};

const normalizeRouteSegmentEventInput = async (req) => {
    const rawBody = req.body || {};

    // Client may send all fields inside a "data" JSON string (multipart/form-data pattern)
    let topLevel = { ...rawBody };
    if (typeof rawBody.data === 'string') {
        try {
            const parsed = JSON.parse(rawBody.data);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                topLevel = { ...parsed, ...rawBody, data: parsed.data ?? rawBody.data };
            }
        } catch { /* not a JSON object, keep as-is */ }
    }

    const payload = { ...topLevel };

    const parsedData = parseJsonField(payload.data, "data");
    if (parsedData !== undefined) payload.data = parsedData;

    const parsedCnNumbers = parseJsonField(payload.cnNumbers, "cnNumbers");
    if (parsedCnNumbers !== undefined) payload.cnNumbers = parsedCnNumbers;

    const parsedFilesMeta = parseJsonField(payload.filesMeta, "filesMeta");
    const filesMeta = await commonUtility.normalizeFilesMeta(parsedFilesMeta ?? payload.filesMeta);

    return {
        payload,
        filesMeta,
    };
};

const mergeIncludeWithDefaults = (defaults, requested) => {
    const requestedSafe = isPlainObject(requested) ? requested : {};
    const merged = { ...defaults };

    for (const key of Object.keys(requestedSafe)) {
        const defaultValue = defaults ? defaults[key] : undefined;
        const requestedValue = requestedSafe[key];

        if (isPlainObject(defaultValue) && isPlainObject(requestedValue)) {
            const childMerged = mergeIncludeWithDefaults(defaultValue, requestedValue);
            if (childMerged.select && childMerged.include && isPlainObject(childMerged.select) && isPlainObject(childMerged.include)) {
                childMerged.select = {
                    ...childMerged.select,
                    ...childMerged.include
                };
                delete childMerged.include;
            }
            merged[key] = childMerged;
            continue;
        }

        if (defaultValue === undefined) {
            merged[key] = requestedValue;
        } else if (requestedValue === true && isPlainObject(defaultValue)) {
            merged[key] = defaultValue;
        } else {
            merged[key] = requestedValue;
        }
    }

    if (merged.select && merged.include && isPlainObject(merged.select) && isPlainObject(merged.include)) {
        merged.select = {
            ...merged.select,
            ...merged.include
        };
        delete merged.include;
    }

    if (defaults?.tripEvents && (merged.tripEvents === true || isPlainObject(merged.tripEvents))) {
        merged.tripEvents = defaults.tripEvents;
    }

    if (defaults?.tripSubEvents && (merged.tripSubEvents === true || isPlainObject(merged.tripSubEvents) || !merged.tripSubEvents)) {
        merged.tripSubEvents = defaults.tripSubEvents;
    }

    return merged;
};

const branchLocationSelect = {
    id: true,
    nameCode: true,
    branchName: true,
    branchCode: true,
    branchAddress1: true,
    branchAddress2: true,
    latitude: true,
    longitude: true,
    city: { select: { name: true } },
    state: { select: { name: true } },
    postalCode: { select: { code: true, name: true } },
};

const shipPointLocationSelect = {
    id: true,
    nameCode: true,
    name: true,
    code: true,
    locationName: true,
    address1: true,
    address2: true,
    latitude: true,
    longitude: true,
    city: { select: { name: true } },
    state: { select: { name: true } },
    postalCode: { select: { code: true, name: true } },
};

const TRIP_DETAILS_DEFAULT_INCLUDE = {
    status: { select: { id: true, codeValue: true } },
    vehicleType: { select: { id: true, vehicleType: true } },
    route: { select: { id: true, name: true, routeKm: true } },
    customer: { select: { id: true, name: true, code: true, nameCode: true } },
    driver: { select: { id: true, name: true, nameCode: true, mobile: true, licenseNumber: true } },
    vehicle: { select: { id: true, vehicleNumber: true, gpsLastLocation: true, gpsLastLocationTime: true } },
    tripSheet: { select: { id: true, tripSheetNumber: true } },
    company: { select: { id: true, name: true, code: true, nameCode: true } },
    vendor: { select: { id: true, name: true, code: true, nameCode: true } },
    selectedBidSupplier: {
        include: {
            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
            status: { select: { id: true, codeValue: true } },
        },
    },
    bid: {
        include: {
            status: { select: { id: true, codeValue: true } },
            bidSuppliers: {
                include: {
                    vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                    status: { select: { id: true, codeValue: true } },
                },
            },
        },
    },
    bookingJobs: {
        include: {
            branch: { select: branchLocationSelect },
            bookingRequest: {
                include: {
                    brStatus: { select: { id: true, codeValue: true } },
                    bookingBranch: { select: branchLocationSelect },
                    servingBranch: { select: branchLocationSelect },
                    deliveryBranch: { select: branchLocationSelect },
                    consignor: { select: shipPointLocationSelect },
                    consignee: { select: shipPointLocationSelect },
                    customerContract: { select: { id: true, nameCode: true } },
                    customer: { select: { id: true, nameCode: true } },
                    gc: {
                        include: {
                            gcType: { select: { id: true, codeValue: true } },
                            gcStatus: { select: { id: true, codeValue: true } },
                            bookingBranch: { select: branchLocationSelect },
                            servingBranch: { select: branchLocationSelect },
                            deliveryBranch: { select: branchLocationSelect },
                            consignor: { select: shipPointLocationSelect },
                            consignee: { select: shipPointLocationSelect },
                            customerContract: { select: { id: true, nameCode: true } },
                            customer: { select: { id: true, nameCode: true } },
                        },
                    },
                },
            },
            goodsConsignment: {
                include: {
                    gcType: { select: { id: true, codeValue: true } },
                    gcStatus: { select: { id: true, codeValue: true } },
                    bookingBranch: { select: branchLocationSelect },
                    servingBranch: { select: branchLocationSelect },
                    deliveryBranch: { select: branchLocationSelect },
                    consignor: { select: shipPointLocationSelect },
                    consignee: { select: shipPointLocationSelect },
                    customerContract: { select: { id: true, nameCode: true } },
                    customer: { select: { id: true, nameCode: true } },
                },
            },
        },
    },
    tripHandlers: {
        include: {
            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
            details: {
                include: {
                    role: { select: { id: true, roleName: true, code: true } },
                    selectedBidSupplier: {
                        include: {
                            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                            status: { select: { id: true, codeValue: true } },
                        },
                    },
                },
            },
            bid: {
                include: {
                    status: { select: { id: true, codeValue: true } },
                    bidSuppliers: {
                        include: {
                            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                            status: { select: { id: true, codeValue: true } },
                        },
                    },
                },
            },
        },
    },
    tripEquipments: {
        include: {
            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
            details: {
                include: {
                    equipment: { select: { id: true, itemName: true, itemCode: true, nameCode: true } },
                    selectedBidSupplier: {
                        include: {
                            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                            status: { select: { id: true, codeValue: true } },
                        },
                    },
                },
            },
            bid: {
                include: {
                    status: { select: { id: true, codeValue: true } },
                    bidSuppliers: {
                        include: {
                            vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                            status: { select: { id: true, codeValue: true } },
                        },
                    },
                },
            },
        },
    },
    vehicleInfos: {
        include: {
            bidSupplier: {
                include: {
                    vendor: { select: { id: true, name: true, code: true, nameCode: true } },
                    status: { select: { id: true, codeValue: true } },
                },
            },
        },
    },
    routeSegment: {
        orderBy: { sequence: "asc" },
        include: {
            operationEvents: { orderBy: { eventDateTime: "desc" } },
        },
    },
    routeSegmentEvents: { orderBy: { eventDateTime: "desc" } },
    advanceBudgetMatrix: true,
    tripEvents: {
        include: {
            event: { select: { id: true, eventCode: true, nameCode: true } },
        },
    },
    tripSubEvents: {
        orderBy: { eventDate: "desc" },
        include: {
            sbEvent: {
                select: {
                    id: true,
                    subEventCode: true,
                    nameCode: true,
                    eventId: true,
                    event: {
                        select: {
                            id: true,
                            eventCode: true,
                            nameCode: true,
                            eventName: { select: { id: true, codeValue: true } },
                        },
                    },
                    subEventName: { select: { id: true, codeValue: true } },
                },
            },
        },
    },
    VB_Trip_Track: {
        where: { recordType: "STATUS" },
        include: {
            status: { select: { id: true, codeValue: true } },
        },
        orderBy: { createdAt: "asc" },
    },
    bid: { select: { id: true, bidNumber: true, statusId: true } },
};


/**
 * @swagger
 * tags:
 *   - name: Operation Trip
 *     description: Operational trip allocation and lifecycle APIs
 *
 * components:
 *   schemas:
 *     OperationTripAllocate:
 *       type: object
 *       required: [source, destination, routeName, loadStatus]
 *       properties:
 *         vehicleTypeId:
 *           type: string
 *         vehicleTypeName:
 *           type: string
 *         jobIds:
 *           type: array
 *           items:
 *             type: string
 *         jobNames:
 *           type: array
 *           items:
 *             type: string
 *         source:
 *           type: string
 *         via:
 *           type: array
 *           items:
 *             type: string
 *         destination:
 *           type: string
 *         transportMode:
 *           type: string
 *           example: Road
 *         ownershipType:
 *           type: string
 *           enum: [Own, Market, Dedicated, Associate]
 *         loadStatus:
 *           type: string
 *           enum: [EMPTY, LOADED]
 *         tripSheetId:
 *           type: string
 *         vehicleId:
 *           type: string
 *         driverId:
 *           type: string
 *         legBehavior:
 *           type: array
 *           items:
 *             type: string
 *         startDate:
 *           type: string
 *           format: date-time
 *           description: Optional. If not provided, system current datetime is used.
 *         endDate:
 *           type: string
 *           format: date-time
 *           description: Optional for both EMPTY and LOADED. If not provided in LOADED, it is auto-calculated.
 *         routeName:
 *           type: string
 *         routeId:
 *           type: string
 *         branchId:
 *           type: string
 *           description: Optional branch/location id for trip master
 *         routeKm:
 *           type: number
 *         routeEta:
 *           type: string
 *         routeEtaSeconds:
 *           type: integer
 *         routeSegment:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               sequence:
 *                 type: number
 *                 example: 1
 *               location:
 *                 type: string
 *                 example: New Delhi
 *               lat:
 *                 type: number
 *                 example: 28.6139298
 *               lng:
 *                 type: number
 *                 example: 77.2088282
 *               pickupWeight:
 *                 type: number
 *                 example: 223
 *               distance:
 *                 type: number
 *                 example: 0
 *               duration:
 *                 type: number
 *                 example: 0
 *               deliveryWeight:
 *                 type: number
 *                 example: 0
 *               loadCns:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["CN300206T", "CN300207T"]
 *               unloadCns:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: []
 *               balanceWeight:
 *                 type: number
 *                 example: 223
 *             required:
 *               - sequence
 *               - location
 *               - lat
 *               - lng
 *               - pickupWeight
 *               - distance
 *               - duration
 *               - deliveryWeight
 *               - loadCns
 *               - unloadCns
 *               - balanceWeight
 *           example:
 *             - sequence: 1
 *               location: New Delhi
 *               lat: 28.6139298
 *               lng: 77.2088282
 *               pickupWeight: 223
 *               distance: 0
 *               duration: 0
 *               deliveryWeight: 0
 *               loadCns: ["CN300206T", "CN300207T"]
 *               unloadCns: []
 *               balanceWeight: 223
 *     OperationTripUpdate:
 *       type: object
 *       properties:
 *         remark:
 *           type: string
 *           description: Optional note stored in trip update history.
 *         source:
 *           type: string
 *         via:
 *           type: array
 *           items:
 *             type: string
 *         destination:
 *           type: string
 *         transportMode:
 *           type: string
 *         ownershipType:
 *           type: string
 *           enum: [Own, Market, Dedicated, Associate]
 *         loadStatus:
 *           type: string
 *           enum: [EMPTY, LOADED]
 *         vehicleTypeId:
 *           type: string
 *         tripSheetId:
 *           type: string
 *         vehicleId:
 *           type: string
 *         driverId:
 *           type: string
 *         legBehavior:
 *           type: array
 *           items:
 *             type: string
 *         routeName:
 *           type: string
 *         routeId:
 *           type: string
 *         branchId:
 *           type: string
 *           description: Optional branch/location id for trip master
 *         routeKm:
 *           type: number
 *         routeEta:
 *           type: string
 *         routeEtaSeconds:
 *           type: integer
 *         routeSegment:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               sequence:
 *                 type: number
 *                 example: 1
 *               location:
 *                 type: string
 *                 example: New Delhi
 *               lat:
 *                 type: number
 *                 example: 28.6139298
 *               lng:
 *                 type: number
 *                 example: 77.2088282
 *               pickupWeight:
 *                 type: number
 *                 example: 223
 *               distance:
 *                 type: number
 *                 example: 0
 *               duration:
 *                 type: number
 *                 example: 0
 *               deliveryWeight:
 *                 type: number
 *                 example: 0
 *               loadCns:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["CN300206T", "CN300207T"]
 *               unloadCns:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: []
 *               balanceWeight:
 *                 type: number
 *                 example: 223
 *             required:
 *               - sequence
 *               - location
 *               - lat
 *               - lng
 *               - pickupWeight
 *               - distance
 *               - duration
 *               - deliveryWeight
 *               - loadCns
 *               - unloadCns
 *               - balanceWeight
 *           example:
 *             - sequence: 1
 *               location: New Delhi
 *               lat: 28.6139298
 *               lng: 77.2088282
 *               pickupWeight: 223
 *               distance: 0
 *               duration: 0
 *               deliveryWeight: 0
 *               loadCns: ["CN300206T", "CN300207T"]
 *               unloadCns: []
 *               balanceWeight: 223
 *     OperationTripCancel:
 *       type: object
 *       properties:
 *         reason:
 *           type: string
 *         nextStatusId:
 *           type: string
 *           description: Optional cancel status override. Must point to Cancelled/Canceled status.
 *     OperationTripRouteSegmentEvent:
 *       type: object
 *       required:
 *         - tripId
 *         - routeSegmentId
 *         - eventType
 *       properties:
 *         tripId:
 *           type: string
 *         routeSegmentId:
 *           type: string
 *         eventType:
 *           type: string
 *           enum: [ARRIVE, LOAD, UNLOAD, DEPARTURE, LOAD_START, LOAD_END, UNLOAD_START, UNLOAD_END, VEHICLE_ARRIVED, VEHICLE_DEPARTED, RESCHEDULE]
 *         data:
 *           oneOf:
 *             - type: object
 *               properties:
 *                 eventDateTime:
 *                   type: string
 *                   format: date-time
 *                 remarks:
 *                   type: string
 *             - type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   cnNumber:
 *                     type: string
 *                   loadDateTime:
 *                     type: string
 *                     format: date-time
 *                   loadQty:
 *                     type: number
 *                   unloadDateTime:
 *                     type: string
 *                     format: date-time
 *                   unloadQty:
 *                     type: number
 *                   podStatus:
 *                     type: string
 *                   podDocuments:
 *                     type: array
 *                     items:
 *                       type: object
 *                   remarks:
 *                     type: string
 *         eventDate:
 *           type: string
 *           format: date-time
 *           description: Optional. Defaults to current datetime.
 *         cnNumbers:
 *           type: array
 *           items:
 *             type: string
 *           description: Optional. If omitted for load/unload events, segment loadCns/unloadCns are used.
 *         remarks:
 *           type: string
 *       example:
 *         tripId: "06bf8d76-f584-4560-ae50-56d805a33e75"
 *         routeSegmentId: "dabf6d34-0705-4ef2-abbe-f7938a933512"
 *         eventType: LOAD
 *         data:
 *           - cnNumber: "CN300206T"
 *             loadDateTime: "2026-06-06T09:38:03.000Z"
 *             loadQty: 33
 *             remarks: "okk"
 *     OperationTripAddEvent:
 *       type: object
 *       required: [tripId, eventDate]
 *       properties:
 *         tripId:
 *           type: string
 *           description: Trip ID
 *         eventId:
 *           type: string
 *           description: Main Event ID (provide eventId or sbEventId)
 *         sbEventId:
 *           type: string
 *           description: Sub Event ID (provide eventId or sbEventId)
 *         eventDate:
 *           type: string
 *           format: date-time
 *           description: Date & time of event
 *         remark:
 *           type: string
 *           description: Optional remark
 */

/**
 * @swagger
 * /trip/search-trip:
 *   post:
 *     summary: Search trips
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               page:
 *                 type: integer
 *               limit:
 *                 type: integer
 *               search:
 *                 type: string
 *               statusId:
 *                 type: string
 *               vehicleId:
 *                 type: string
 *               driverId:
 *                 type: string
 *               routeId:
 *                 type: string
 *               loadStatus:
 *                 type: string
 *                 enum: [EMPTY, LOADED]
 *               startDateFrom:
 *                 type: string
 *                 format: date-time
 *               startDateTo:
 *                 type: string
 *                 format: date-time
 *     responses:
 *       200:
 *         description: Trips loaded
 */

/**
 * @swagger
 * /trip:
 *   get:
 *     summary: Get trips
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *       - in: query
 *         name: statusId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Trips loaded
 */

/**
 * @swagger
 * /trip/details-trip/{id}:
 *   post:
 *     summary: Get trip details by ID
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Trip details loaded
 *       404:
 *         description: Trip not found
 */

/**
 * @swagger
 * /trip/details-empty-trip/{id}:
 *   post:
 *     summary: Get empty trip details by ID
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Empty trip details loaded
 *       404:
 *         description: Empty trip not found
 */

/**
 * @swagger
 * /trip/{id}:
 *   get:
 *     summary: Get trip by ID
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Trip details loaded
 */

/**
 * @swagger
 * /trip/fetch-jobs:
 *   post:
 *     summary: Fetch jobs available for trip route
 *     description: Resolves source/via/destination as branch or city and returns unassigned Due transport jobs matching Pickup, Linehaul, Delivery, or Pickup and Delivery leg behavior.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [source, destination]
 *             properties:
 *               source:
 *                 type: string
 *                 description: Branch id/code/name or city id/name. Pickup and linehaul jobs are matched from this location.
 *               via:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Branch/city route stops used as next locations.
 *               destination:
 *                 type: string
 *                 description: Branch id/code/name or city id/name used as final next location.
 *               legBehavior:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [Pickup, Linehaul, Delivery, Pickup and Delivery]
 *     responses:
 *       200:
 *         description: Jobs loaded
 */

/**
 * @swagger
 * /trip/allocateTrip:
 *   post:
 *     summary: Allocate booking jobs and create a trip
 *     description: Validates vehicle and driver availability so their trip date windows do not overlap.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripAllocate'
 *     responses:
 *       200:
 *         description: Trip allocated successfully
 *       422:
 *         description: Vehicle or driver overlaps with another trip
 */

/**
 * @swagger
 * /trip/edit-trip/{id}:
 *   put:
 *     summary: Edit a trip
 *     description: If vehicle, driver, startDate, or endDate changes, the API rejects overlapping trip windows.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripUpdate'
 *     responses:
 *       200:
 *         description: Trip updated successfully
 *       422:
 *         description: Vehicle or driver overlaps with another trip
 */

/**
 * @swagger
 * /trip/start-date/{id}:
 *   put:
 *     summary: Update trip start date
 *     description: Updates only startDate, saves update history, and validates overlap for current trip vehicle/driver.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [startDate]
 *             properties:
 *               startDate:
 *                 type: string
 *                 format: date-time
 *               remark:
 *                 type: string
 *               nextStatusId:
 *                 type: string
 *                 description: Optional status override. Defaults to Started when configured.
 *     responses:
 *       200:
 *         description: Trip start date updated successfully
 *       422:
 *         description: Trip overlaps with another trip
 */

/**
 * @swagger
 * /trip/end-date/{id}:
 *   put:
 *     summary: Update trip end date
 *     description: Updates only endDate, saves update history, and validates overlap for current trip vehicle/driver.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [endDate]
 *             properties:
 *               endDate:
 *                 type: string
 *                 format: date-time
 *               remark:
 *                 type: string
 *               nextStatusId:
 *                 type: string
 *                 description: Optional status override. Defaults to Ended when configured.
 *     responses:
 *       200:
 *         description: Trip end date updated successfully
 *       422:
 *         description: Trip overlaps with another trip
 */

/**
 * @swagger
 * /trip/route-segment/{segmentId}:
 *   put:
 *     summary: Record a route segment operational event
 *     description: Updates route segment event timestamps and writes trip tracking. Supports application/json and multipart/form-data payloads. For UNLOAD events you can send podStatus and podDocuments, and upload POD files using files + filesMeta.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: segmentId
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: tripId
 *         required: false
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripRouteSegmentEvent'
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [tripId, eventType, data]
 *             properties:
 *               tripId:
 *                 type: string
 *               eventType:
 *                 type: string
 *                 enum: [ARRIVE, LOAD, UNLOAD, DEPARTURE, LOAD_START, LOAD_END, UNLOAD_START, UNLOAD_END, VEHICLE_ARRIVED, VEHICLE_DEPARTED, RESCHEDULE]
 *               data:
 *                 type: string
 *                 description: JSON string. For UNLOAD, each item can include podStatus and podDocuments.
 *               cnNumbers:
 *                 type: string
 *                 description: Optional JSON array string.
 *               remarks:
 *                 type: string
 *               filesMeta:
 *                 type: string
 *                 description: JSON array string. Each item should include uniqueId and cnNumber.
 *               files:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *     responses:
 *       200:
 *         description: Route segment event recorded successfully
 *       400:
 *         description: Invalid event payload or branch resolution failure for CN tracking
 *       404:
 *         description: Route segment or CN not found
 *
 * /trip/route-segment:
 *   post:
 *     summary: Record a route segment operation event
 *     description: Accepts ARRIVE, LOAD, UNLOAD and DEPARTURE payloads. LOAD/UNLOAD writes CN tracking; all events write trip tracking and route segment event rows.
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripRouteSegmentEvent'
 *     responses:
 *       200:
 *         description: Route segment event recorded successfully
 *       400:
 *         description: Invalid event payload
 *       404:
 *         description: Route segment or CN not found
 */

/**
 * @swagger
 * /trip/cancel-trip/{id}:
 *   put:
 *     summary: Cancel a trip
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripCancel'
 *     responses:
 *       200:
 *         description: Trip cancelled successfully
 *       404:
 *         description: Trip not found
 */

router.all("*", authService.validate);



const handleSearchTrip = (req, res, next) => {
    if (req.user.role !== "Super Admin") {
        req.body.clientId = req.user.clientId;
        req.body.companyId = req.headers["company"] || req.user.companyId;
    }

    const filters = isPlainObject(req.body?.filters) ? req.body.filters : null;
    const wantsCancelled = filters && (filters.isCancelled === true || filters.isCancelled === "true");

    if (filters && isPlainObject(filters.status) && isPlainObject(filters.status.codeValue)) {
        filters["status.codeValue"] = {
            ...(isPlainObject(filters["status.codeValue"]) ? filters["status.codeValue"] : {}),
            ...filters.status.codeValue,
        };

        const { codeValue, ...remainingStatus } = filters.status;
        if (Object.keys(remainingStatus).length > 0) {
            filters.status = remainingStatus;
        } else {
            delete filters.status;
        }
    }

    if (wantsCancelled && filters) {
        // When cancelled filter is requested, rely on boolean field only.
        filters.isCancelled = true;
        delete filters.status;
        delete filters["status.codeValue"];
    }

    req.body.include = mergeIncludeWithDefaults(
        TRIP_DETAILS_DEFAULT_INCLUDE,
        req.body.include,
    );

    return requestHandler(withTripResponseMapping(fetchAllData))(req, res, next);
};

router.post("/search-trip", handleSearchTrip);
router.post("/search", handleSearchTrip);

router.post("/details-trip/:id", (req, res, next) => {
    req.body = req.body || {};

    if (req.user.role !== "Super Admin") {
        req.body.clientId = req.user.clientId;
        req.body.companyId = req.headers["company"] || req.user.companyId;
    }

    if (req.body.print === true) {
        return requestHandler(printTrip)(req, res, next);
    }

    req.body.include = mergeIncludeWithDefaults(
        TRIP_DETAILS_DEFAULT_INCLUDE,
        req.body.include,
    );

    return requestHandler(withTripResponseMapping(fetchById))(req, res, next);
});

router.post("/details-empty-trip/:id", (req, res, next) => {
    req.body = req.body || {};

    if (req.user.role !== "Super Admin") {
        req.body.clientId = req.user.clientId;
        req.body.companyId = req.headers["company"] || req.user.companyId;
    }

    req.body.include = mergeIncludeWithDefaults(
        TRIP_DETAILS_DEFAULT_INCLUDE,
        req.body.include,
    );

    return requestHandler(withTripResponseMapping(async () => {
        const result = await fetchById(req);
        const trip = result?.data?.data || result?.data;

        if (trip?.loadStatus !== "EMPTY") {
            throw AppError.notFound("Empty trip not found");
        }

        return result;
    }))(req, res, next);
});

router.post("/fetch-jobs", requestHandler(async (req) => {
    validateFetchTripJobsPayload(req.body);
    return tripService.fetchJobsForTrip({
        ...req.body,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
    });
}));

router.post("/allocateTrip", requestHandler(async (req) => {
    validateAllocateTripPayload(req.body);
    return tripService.allocateTrip({
        ...req.body,
        entrySource: req.body.entrySource || req.user.loginSource,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        branchId: req.headers["branch"] || req.user.branchId,
        createdBy: req.user.name,
        createdById: req.user.id,
        createdByRole: req.user.role,
    });
}));

router.put("/allocate-resource/:tripId", requestHandler(async (req) => {
    validateAllocateResourcesPayload(req.body);
    return tripService.allocateResources({
        ...req.body,
        tripId: req.params.tripId,
        nextStatusId: req.body?.nextStatusId,
        clientId: req.user.clientId,
        branchId: req.user.branchId,
        allocatedBy: req.user.name,
        allocatedById: req.user.id,
        allocatedByRole: req.user.role,
        allocatedAt: new Date(),
        companyId: req.headers["company"] || req.user.companyId,
    });
}));

router.put("/release-trip/:tripId", requestHandler(async (req) => {
    return tripService.releaseTrip({
        tripId: req.params.tripId,
        nextStatusId: req.body?.nextStatusId,
        clientId: req.user.clientId,
        updateBy: req.user.name,
        updateById: req.user.id,
        updateByRole: req.user.role,
        updateAt: new Date(),
        companyId: req.headers["company"] || req.user.companyId,
    });
}));

/**
 * @swagger
 * /trip/add-tripEvent:
 *   post:
 *     summary: Add an event or sub-event to a trip
 *     tags: [Operation Trip]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OperationTripAddEvent'
 *     responses:
 *       200:
 *         description: Trip event or sub-event added successfully
 *       400:
 *         description: Invalid event payload or missing event ID
 *       404:
 *         description: Trip or event not found
 */
router.post("/add-tripEvent", requestHandler(async (req) => {
    validateAddTripEventPayload(req.body);
    const { tripId, eventId, sbEventId, subEventId, eventDate, remark } = req.body;

    return tripService.addTripEvent({
        tripId,
        eventId,
        sbEventId,
        subEventId,
        eventDate,
        remark,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        createdBy: req.user.name,
        createdById: req.user.id,
        createdByRole: req.user.role,
    });
}));

router.put("/edit-trip/:id", requestHandler(async (req) => {
    validateUpdateTripPayload(req.body);
    return tripService.updateTrip(req.params.id, {
        ...req.body,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        branchId: req.body.branchId || req.headers["branch"] || req.user.branchId,
        updatedBy: req.user.name,
        updatedById: req.user.id,
        updatedByRole: req.user.role,
    });
}));

router.put("/route-segment/:segmentId", uploadImage.any(), requestHandler(async (req) => {
    const { payload, filesMeta } = await normalizeRouteSegmentEventInput(req);
    validateRouteSegmentEventPayload(payload);
    const files = req.files && req.files.length > 0 ? req.files : (req.file ? [req.file] : []);

    return tripService.recordRouteSegmentEvent({
        segmentId: req.params.segmentId,
        tripId: payload.tripId,
        eventType: payload.eventType,
        eventDate: payload.eventDate,
        cnNumbers: payload.cnNumbers,
        data: payload.data,
        remarks: payload.remarks,
        files,
        filesMeta,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        createdBy: req.user.name,
        createdById: req.user.id,
        createdByRole: req.user.role,
    });
}));

router.post("/route-segment", uploadImage.any(), requestHandler(async (req) => {
    const { payload, filesMeta } = await normalizeRouteSegmentEventInput(req);
    validateRouteSegmentEventPayload(payload);
    const files = req.files && req.files.length > 0 ? req.files : (req.file ? [req.file] : []);

    return tripService.recordRouteSegmentEvent({
        segmentId: payload.routeSegmentId,
        tripId: payload.tripId,
        eventType: payload.eventType,
        data: payload.data,
        remarks: payload.remarks,
        files,
        filesMeta,
        clientId: req.user.clientId,
        companyId: req.headers["company"],
        createdBy: req.user.name,
        createdById: req.user.id,
        createdByRole: req.user.role,
    });
}));

router.put("/start-date/:id", requestHandler(async (req) => {
    validateStartDatePayload(req.body);
    return tripService.updateTripStartDate({
        tripId: req.params.id,
        startDate: req.body.startDate,
        remark: req.body.remark,
        nextStatusId: req.body.nextStatusId,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        updatedBy: req.user.name,
        updatedById: req.user.id,
        updatedByRole: req.user.role,
    });
}));

router.put("/end-date/:id", requestHandler(async (req) => {
    validateEndDatePayload(req.body);
    return tripService.updateTripEndDate({
        tripId: req.params.id,
        endDate: req.body.endDate,
        remark: req.body.remark,
        nextStatusId: req.body.nextStatusId,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        updatedBy: req.user.name,
        updatedById: req.user.id,
        updatedByRole: req.user.role,
    });
}));

router.put("/cancel-trip/:id", requestHandler(async (req) => {
    validateCancelTripPayload(req.body);
    return tripService.cancelTrip({
        tripId: req.params.id,
        clientId: req.user.clientId,
        companyId: req.headers["company"] || req.user.companyId,
        cancelledBy: req.user.name,
        cancelledById: req.user.id,
        cancelledByRole: req.user.role,
        reason: req.body?.reason,
        nextStatusId: req.body?.nextStatusId,
    });
}));

module.exports = router;
