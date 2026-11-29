const AppError = require("../../../../shared/errors/AppError");

const ensureString = (value, field) => {
    if (value === undefined || value === null || String(value).trim() === "") {
        throw AppError.badRequest(`${field} is required`);
    }
};

const ensureDate = (value, field) => {
    ensureString(value, field);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw AppError.badRequest(`${field} must be a valid date`);
    }
};

const ensureOptionalDate = (value, field) => {
    if (value === undefined || value === null || value === "") return;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw AppError.badRequest(`${field} must be a valid date`);
    }
};

const ensureObject = (value, fieldName) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw AppError.badRequest(`${fieldName} must be an object`);
    }
};

const ensureNonEmptyString = (value, fieldName) => {
    if (typeof value !== "string" || !value.trim()) {
        throw AppError.badRequest(`${fieldName} is required`);
    }
};

const ensureValidDate = (value, fieldName) => {
    if (!value || Number.isNaN(new Date(value).getTime())) {
        throw AppError.badRequest(`${fieldName} must be a valid date`);
    }
};

const ensureArray = (value, fieldName) => {
    if (value !== undefined && !Array.isArray(value)) {
        throw AppError.badRequest(`${fieldName} must be an array`);
    }
};

const ensureOptionalNumber = (value, fieldName) => {
    if (value === undefined || value === null || value === "") return;
    if (Number.isNaN(Number(value))) {
        throw AppError.badRequest(`${fieldName} must be a valid number`);
    }
};

const ensureOptionalStringArray = (value, fieldName) => {
    if (value === undefined || value === null) return;
    ensureArray(value, fieldName);
    value.forEach((item, index) => {
        if (item === undefined || item === null || String(item).trim() === "") {
            throw AppError.badRequest(`${fieldName}[${index}] must be a non-empty string`);
        }
    });
};

const ensureRouteSegment = (value) => {
    if (value === undefined || value === null) return;
    ensureArray(value, "routeSegment");
    value.forEach((segment, index) => {
        if (!segment || typeof segment !== "object" || Array.isArray(segment)) {
            throw AppError.badRequest(`routeSegment[${index}] must be an object`);
        }

        const hasFrom = segment.from !== undefined && segment.from !== null && String(segment.from).trim() !== "";
        const hasTo = segment.to !== undefined && segment.to !== null && String(segment.to).trim() !== "";
        const hasLocation = segment.location !== undefined && segment.location !== null && String(segment.location).trim() !== "";

        if (hasFrom || hasTo) {
            ensureString(segment.from, `routeSegment[${index}].from`);
            ensureString(segment.to, `routeSegment[${index}].to`);
            return;
        }

        if (!hasLocation) {
            throw AppError.badRequest(`routeSegment[${index}] must include either from/to or location`);
        }

        [
            "sequence",
            "lat",
            "lng",
            "pickupWeight",
            "distance",
            "duration",
            "deliveryWeight",
            "loadCns",
            "unloadCns",
            "balanceWeight",
        ].forEach((field) => {
            const value = segment[field];
            const isMissing = !Object.prototype.hasOwnProperty.call(segment, field)
                || value === null
                || value === "";

            if (isMissing) {
                throw AppError.badRequest(`routeSegment[${index}].${field} is required`);
            }
        });

        [
            "sequence",
            "lat",
            "lng",
            "pickupWeight",
            "distance",
            "duration",
            "deliveryWeight",
            "balanceWeight",
        ].forEach((field) => ensureOptionalNumber(segment[field], `routeSegment[${index}].${field}`));

        ensureOptionalStringArray(segment.loadCns, `routeSegment[${index}].loadCns`);
        ensureOptionalStringArray(segment.unloadCns, `routeSegment[${index}].unloadCns`);
    });
};

const ensureOptionalNonEmptyString = (value, fieldName) => {
    if (value !== undefined && value !== null) {
        ensureNonEmptyString(value, fieldName);
    }
};

const ROUTE_SEGMENT_EVENT_TYPES = [
    "ARRIVE",
    "LOAD",
    "UNLOAD",
    "DEPARTURE",
    "LOAD_START",
    "LOAD_END",
    "UNLOAD_START",
    "UNLOAD_END",
    "SKIP",
    "RESCHEDULE",
];

function validateAllocateTripPayload(body = {}) {
    if (!body.vehicleTypeId && !body.vehicleTypeName) {
        throw AppError.badRequest("vehicleTypeId or vehicleTypeName is required");
    }

    ensureString(body.source, "source");
    ensureString(body.destination, "destination");
    ensureString(body.routeName, "routeName");
    ensureString(body.loadStatus, "loadStatus");
    ensureRouteSegment(body.routeSegment);
    ensureOptionalDate(body.startDate, "startDate");
    ensureOptionalDate(body.tripPlanStartDate, "tripPlanStartDate");
    ensureOptionalDate(body.endDate, "endDate");
}

function validateFetchTripJobsPayload(body = {}) {
    ensureObject(body, "request body");
    ensureString(body.source, "source");
    ensureString(body.destination, "destination");
    ensureArray(body.via, "via");
    ensureArray(body.legBehavior, "legBehavior");
}

function validateUpdateTripPayload(body = {}) {
    if (!body || Object.keys(body).length === 0) {
        throw AppError.badRequest("Update payload is required");
    }

    ensureRouteSegment(body.routeSegment);
    ensureArray(body.jobIds, "jobIds");
    ensureArray(body.jobNames, "jobNames");
}

function validateAllocateResourcesPayload(body = {}) {
    ensureObject(body, "request body");
    ensureOptionalNonEmptyString(body.nextStatusId, "nextStatusId");

    if (body.lastResponseDate !== undefined) {
        ensureValidDate(body.lastResponseDate, "lastResponseDate");
    }

    if (body.vehicleSuppliers !== undefined) {
        ensureObject(body.vehicleSuppliers, "vehicleSuppliers");
        ensureArray(body.vehicleSuppliers.suppliers, "vehicleSuppliers.suppliers");
    }

    if (body.handlers !== undefined) {
        ensureObject(body.handlers, "handlers");
        ensureArray(body.handlers.details, "handlers.details");
        ensureArray(body.handlers.suppliers, "handlers.suppliers");
    }

    if (body.equipments !== undefined) {
        ensureObject(body.equipments, "equipments");
        ensureArray(body.equipments.details, "equipments.details");
        ensureArray(body.equipments.suppliers, "equipments.suppliers");
    }
}

function validateAddTripEventPayload(body = {}) {
    ensureObject(body, "request body");
    ensureNonEmptyString(body.tripId, "tripId");
    const hasEvent = Boolean(body.eventId);
    const hasSubEvent = Boolean(body.sbEventId || body.subEventId);
    if (!hasEvent && !hasSubEvent) {
        throw AppError.badRequest("eventId or subEventId/sbEventId is required");
    }
    if (body.eventId) ensureNonEmptyString(body.eventId, "eventId");
    if (body.sbEventId) ensureNonEmptyString(body.sbEventId, "sbEventId");
    if (body.subEventId) ensureNonEmptyString(body.subEventId, "subEventId");
    ensureValidDate(body.eventDate, "eventDate");
}

function validateEndDatePayload(body = {}) {
    ensureObject(body, "request body");
    ensureValidDate(body.endDate, "endDate");
    ensureOptionalNonEmptyString(body.nextStatusId, "nextStatusId");
}

function validateStartDatePayload(body = {}) {
    ensureObject(body, "request body");
    ensureValidDate(body.startDate, "startDate");
    ensureOptionalNonEmptyString(body.nextStatusId, "nextStatusId");
}

function validateCancelTripPayload(body = {}) {
    ensureObject(body, "request body");
    ensureOptionalNonEmptyString(body.reason, "reason");
    ensureOptionalNonEmptyString(body.nextStatusId, "nextStatusId");
}

function validateRouteSegmentEventPayload(body = {}) {
    ensureObject(body, "request body");
    ensureNonEmptyString(body.eventType, "eventType");

    const eventType = String(body.eventType).trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (!ROUTE_SEGMENT_EVENT_TYPES.includes(eventType)) {
        throw AppError.badRequest(`eventType must be one of: ${ROUTE_SEGMENT_EVENT_TYPES.join(", ")}`);
    }

    if (body.data !== undefined) {
        if (["LOAD", "UNLOAD", "LOAD_START", "LOAD_END", "UNLOAD_START", "UNLOAD_END"].includes(eventType)) {
            ensureArray(body.data, "data");
            if (!body.data.length) throw AppError.badRequest("data must be a non-empty array");
            body.data.forEach((item, index) => {
                ensureObject(item, `data[${index}]`);
                ensureNonEmptyString(item.cnNumber, `data[${index}].cnNumber`);

                const rawDate = eventType.startsWith("LOAD")
                    ? (item.loadDateTime || item.eventDateTime)
                    : (item.unloadDateTime || item.eventDateTime);

                ensureValidDate(
                    rawDate,
                    eventType.startsWith("LOAD") ? `data[${index}].loadDateTime` : `data[${index}].unloadDateTime`,
                );

                if (eventType.startsWith("UNLOAD")) {
                    if (item.podStatus !== undefined && item.podStatus !== null) {
                        ensureNonEmptyString(item.podStatus, `data[${index}].podStatus`);
                    }

                    if (item.podDocuments !== undefined && !Array.isArray(item.podDocuments)) {
                        throw AppError.badRequest(`data[${index}].podDocuments must be an array`);
                    }
                }

                if (item.ghus !== undefined && item.ghus !== null && !Array.isArray(item.ghus)) {
                    throw AppError.badRequest(`data[${index}].ghus must be an array`);
                }
            });
        } else if (eventType === "RESCHEDULE") {
            ensureObject(body.data, "data");
            ensureArray(body.data.sequence, "data.sequence");
            if (!body.data.sequence.length) throw AppError.badRequest("data.sequence must be a non-empty array");
            body.data.sequence.forEach((segId, index) => {
                ensureNonEmptyString(segId, `data.sequence[${index}]`);
            });
        } else {
            ensureObject(body.data, "data");
            const dateVal = body.data.eventDateTime || body.data.loadDateTime || body.data.unloadDateTime;
            if (dateVal !== undefined && dateVal !== null && dateVal !== "") {
                ensureValidDate(dateVal, "data.eventDateTime");
            }
        }
    } else {
        ensureOptionalDate(body.eventDate, "eventDate");
        ensureOptionalStringArray(body.cnNumbers, "cnNumbers");
        ensureOptionalNonEmptyString(body.remarks, "remarks");
    }
}

module.exports = {
    validateAllocateTripPayload,
    validateFetchTripJobsPayload,
    validateUpdateTripPayload,
    validateAllocateResourcesPayload,
    validateAddTripEventPayload,
    validateEndDatePayload,
    validateStartDatePayload,
    validateCancelTripPayload,
    validateRouteSegmentEventPayload,
};
