const prisma = require('../prisma/prisma');
const utils = {};
const julian = require('julian');
const AppError = require('../errors/AppError');
const { generateApprovalFlow } = require('./approvalFlowService');
const { uploadDocuments } = require('../files/fileAttachmentService');
utils.fetchGeoField = (geo) => {
        switch (geo) {
            case "Country":
                return "countryId";
            case "State":
                return "stateId";
            case "City":
                return "cityId";
            case "Region":
                return "regionId";
            case "Zone":
                return "zoneId";
            case "SubZone":
                return "subZoneId";
            case "Suburb":
                return "suburbId";
            case "PostalCode":
                return "postalCodeId";
            default:
                return null;
        }
};

utils.generateAutoFields = (processType, data, config) => {
    const cfg = config[processType];
    if (!cfg || !cfg.autoFields) return data;
    let newData = { ...data };
    for (const autoField of cfg.autoFields) {
        if (!newData[autoField.key] || newData[autoField.key] === '') {
            // Support function or template string
            if (typeof autoField.generate === 'function') {
                newData[autoField.key] = autoField.generate(newData);
            } else if (typeof autoField.generate === 'string') {
                // Simple template: e.g. "${name}-${code}"
                newData[autoField.key] = autoField.generate.replace(/\$\{(\w+)\}/g, (_, k) => newData[k] || '');
            }
        }
    }
    return newData;
};

// Helper to map errors to user-friendly messages
function mapUserError(err) {
    let userError = 'Unknown error';
    const msg = err.message || '';

    if (msg.includes('Unique constraint failed')) {
        userError = 'This record already exists. Please check for duplicates and try again.';
    } else if (msg.includes('not found for')) {
        userError = msg.replace('not found for', 'not found for field');
    } else if (msg.includes('Missing value for')) {
        userError = msg;
    } else if (msg.includes('Invalid')) {
        userError = msg;
    } else if (msg.toLowerCase().includes('foreign key')) {
        userError = 'Referenced data not found (foreign key error)';
    } else if (msg.toLowerCase().includes('required')) {
        userError = 'Required field missing';
    } else if (msg.toLowerCase().includes('constraint')) {
        userError = 'Constraint violation';
    } else {
        userError = msg.split('\n')[0].replace(/Invalid `prisma.*?` invocation in.*/i, '').trim() || 'Unknown error';
    }

    return userError;
}

utils.mapUserError = mapUserError;

const fetchBookingForTracking = async (prismaClient, bookingId, clientId, companyId) => {
    if (!bookingId) return null;

    return prismaClient.OM_BR_Header.findFirst({
        where: {
            id: bookingId,
            ...(clientId ? { clientId } : {}),
            ...(companyId ? { companyId } : {}),
        },
        select: {
            id: true,
            bookingNo: true,
            servingBranchId: true,
            deliveryBranchId: true,
            bookingBranchId: true,
            clientId: true,
            companyId: true,
        },
    });
};

const fetchTripForTracking = async (prismaClient, tripId, clientId, companyId) => {
    if (!tripId) return null;

    return prismaClient.OPS_PE_TRIP_HEADER.findFirst({
        where: {
            id: tripId,
            ...(clientId ? { clientId } : {}),
            ...(companyId ? { companyId } : {}),
        },
        select: {
            id: true,
            tripNumber: true,
            source: true,
            destination: true,
            clientId: true,
            companyId: true,
        },
    });
};

const fetchGCPackagesForTracking = async (prismaClient, gcId, clientId, companyId) => {
    if (!gcId) return null;

    return prismaClient.OM_CN_Header.findFirst({
        where: {
            id: gcId,
            ...(clientId ? { clientId } : {}),
            ...(companyId ? { companyId } : {}),
        },
        select: {
            id: true,
            bookingId: true,
            clientId: true,
            companyId: true,
            shipmentDetails: {
                select: {
                    id: true,
                    ghuSrNo: true,
                    ghuCode: true,
                },
            },
        },
    });
};

const resolveTrackingPackageNumber = (shipmentDetail) => (
    shipmentDetail?.ghuSrNo
    || shipmentDetail?.ghuCode
    || shipmentDetail?.id
    || null
);

utils.CNTracking = async ({
    cnNumber,
    status,
    fromBranchId,
    toBranchId,
    createdBy,
    createdById,
    createdByRole,
    remarks,
    gcId,
    tripId,
    bookingId,
    clientId,
    companyId,
    tx,
    syncOrderTracking = true,
    syncTripTracking = true,
    syncPackageTracking = false,
}) => {
    const prismaClient = tx || prisma;
    const trackingRemarks = remarks || status;

    const cnTrack = await prismaClient.VB_CN_Track.create({
        data: {
            cnNumber,
            status,
            bookingId,
            tripId,
            fromBranchId,
            toBranchId,
            createdBy,
            createdById,
            createdByRole,
            remarks: trackingRemarks,
            clientId,
            companyId,
            gcId,
            timeStamp : new Date()
        }
    });

    if (syncOrderTracking && bookingId) {
        const booking = await fetchBookingForTracking(prismaClient, bookingId, clientId, companyId);
        if (booking?.bookingNo) {
            await utils.orderTracking({
                bookingId: booking.id,
                bookingNo: booking.bookingNo,
                status,
                source: booking.servingBranchId,
                destination: booking.deliveryBranchId,
                currentLocation: fromBranchId || booking.bookingBranchId || booking.servingBranchId,
                remarks: trackingRemarks,
                createdBy,
                createdById,
                createdByRole,
                clientId: clientId || booking.clientId,
                companyId: companyId || booking.companyId,
                tx,
            });
        }
    }

    if (syncTripTracking && tripId) {
        const trip = await fetchTripForTracking(prismaClient, tripId, clientId, companyId);
        if (trip?.tripNumber) {
            await utils.tripTracking({
                tripId: trip.id,
                tripNumber: trip.tripNumber,
                status,
                source: trip.source,
                destination: trip.destination,
                currentLocation: fromBranchId || trip.source,
                remarks: trackingRemarks,
                createdBy,
                createdById,
                createdByRole,
                clientId: clientId || trip.clientId,
                companyId: companyId || trip.companyId,
                tx,
            });
        }
    }

    if (syncPackageTracking && gcId) {
        const gcData = await fetchGCPackagesForTracking(prismaClient, gcId, clientId, companyId);
        const packageNumbers = [
            ...new Set((gcData?.shipmentDetails || []).map(resolveTrackingPackageNumber).filter(Boolean)),
        ];
        for (const packageNumber of packageNumbers) {
            await utils.packageTracking({
                packageNumber,
                status,
                fromBranchId,
                toBranchId,
                createdBy,
                createdById,
                createdByRole,
                remarks: trackingRemarks,
                bookingId: bookingId || gcData?.bookingId,
                gcId,
                tripId,
                clientId: clientId || gcData?.clientId,
                companyId: companyId || gcData?.companyId,
                tx,
            });
        }
    }

    return cnTrack;

}

utils.orderTracking = async ({
    bookingId,
    bookingNo,
    status,
    source,
    destination,
    currentLocation,
    remarks,
    createdBy,
    createdById,
    createdByRole,
    clientId,
    companyId,
    tx
}) => {
    const prismaClient = tx || prisma;

    return await prismaClient.VB_Order_Track.create({
        data: {
            bookingId,
            bookingNo,
            status,
            source,
            destination,
            currentLocation,
            remarks,
            createdBy,
            createdById,
            createdByRole,
            clientId,
            companyId
        }
    });
}

utils.tripTracking = async ({
    tripId,
    tripNumber,
    recordType,
    recordValue,
    trackingType,
    entryType,
    statusId,
    status,
    eventId,
    source,
    destination,
    currentLocation,
    remarks,
    createdBy,
    createdById,
    createdByRole,
    clientId,
    companyId,
    tx
}) => {
    const prismaClient = tx || prisma;
    const resolvedRecordType = recordType || entryType || trackingType || "STATUS";
    const resolvedRecordValue =
        recordValue
        || eventId
        || status
        || resolvedRecordType;

    return await prismaClient.VB_Trip_Track.create({
        data: {
            tripId,
            tripNumber,
            recordType: resolvedRecordType,
            recordValue: String(resolvedRecordValue),
            statusId: statusId || null,
            eventId: eventId || null,
            source,
            destination,
            currentLocation,
            remarks: remarks || status || null,
            createdBy,
            createdById,
            createdByRole,
            clientId,
            companyId
        }
    });
}

utils.packageTracking = async ({
    packageNumber,
    status,
    fromBranchId,
    toBranchId,
    createdBy,
    createdById,
    createdByRole,
    remarks,
    bookingId,
    gcId,
    tripId,
    clientId,
    companyId,
    tx
}) => {
    const prismaClient = tx || prisma;
    const trackingRemarks = remarks || status;
    return await prismaClient.VB_Package_Track.create({
        data: {
            packageNumber,
            status,
            bookingId,
            gcId,
            tripId,
            fromBranchId,
            toBranchId,
            createdBy,
            createdById,
            createdByRole,
            remarks: trackingRemarks,
            clientId,
            companyId,
            timeStamp: new Date()
        }
    })
}

utils.generateApprovalFlow = generateApprovalFlow;

utils.logVehicleEvent = async function(tx, { vehicleId, oldStatus, newStatus, remarks, createdBy, tripId, jobSheetId, tripSheetId, documentType, documentNumber }) {
    if (!vehicleId || !newStatus) return;
    await tx.FLT_Vehicle_Status_Log.create({
        data: {
            vehicleId,
            oldStatus: oldStatus,
            newStatus,
            eventTime: new Date(),
            remarks: remarks || `Status changed from ${oldStatus || 'N/A'} to ${newStatus}`,
            createdBy: createdBy,
            tripId: tripId || null,
            jobSheetId: jobSheetId || null,
            tripSheetId: tripSheetId || null,
            documentType: documentType,
            documentNumber: documentNumber,
        }
    });
};

utils.normalizeFilesMeta = async function normalizeFilesMeta(input) {
    if (!input) return [];

    // Already an array ➜ return parsed values
    if (Array.isArray(input)) {
        return input
            .map(item => {
                if (typeof item === "string") {
                    try { return JSON.parse(item); }
                    catch { return null; }
                }
                return item; // already object
            })
            .filter(Boolean);
    }

    // Single string ➜ convert to array
    if (typeof input === "string") {
        try {
            const parsed = JSON.parse(input);
            return Array.isArray(parsed) ? parsed : [parsed];
        } catch {
            return [];
        }
    }

    // Single object ➜ wrap into array
    if (typeof input === "object") {
        return [input];
    }

    return [];
}

utils.uploadDocuments = uploadDocuments;

const DOC_TYPE_MODEL_MAP = {
    CN: { model: 'OM_CN_Header', field: 'gcNumber' },
    GC: { model: 'OM_CN_Header', field: 'gcNumber' },
    BR: { model: 'OM_BR_Header', field: 'bookingNo' },
    BOOKING: { model: 'OM_BR_Header', field: 'bookingNo' },
    BOOKINGREQUEST: { model: 'OM_BR_Header', field: 'bookingNo' },
    GSRN: { model: 'PRC_GSRN_Header', field: 'gsrnNumber' },
    PO: { model: 'PRC_PO_Header', field: 'poNumber' },
    PR: { model: 'PRC_PR_Header', field: 'prNumber' },
    RFQ: { model: 'PRC_RFQ_Header', field: 'rfqNumber' },
    ORM: { model: 'FLT_ORM_Header', field: 'ormNumber' },
    JOBSHEET: { model: 'FLT_JobSheet_Header', field: 'jobSheetNumber' },
    TRIPSHEET: { model: 'FLT_TripSheet_Header', field: 'tripSheetNumber' },
    TRIP: { model: 'OPS_PE_TRIP_HEADER', field: 'tripNumber' },
    STN: { model: 'INV_STN_Header', field: 'stnNo' },
    ISTN: { model: 'INV_STN_Header', field: 'stnNo' },
    STOCKTRANSFER: { model: 'INV_STN_Header', field: 'stnNo' },
    TRX: { model: 'INV_TRX_Header', field: 'trxNumber' },
    INVENTORYTRANSACTION: { model: 'INV_TRX_Header', field: 'trxNumber' },
    TICKET: { model: 'OPS_ST_Ticket', field: 'ticketNumber' },
    SUPPORTTICKET: { model: 'OPS_ST_Ticket', field: 'ticketNumber' },
    TRIPEXPENSEREQUEST: { model: 'FLT_Trip_Expense_Request', field: 'expenseRequestNo' },
    TRIPADVANCEREQUEST: { model: 'FLT_Trip_Advance_Request', field: 'advanceRequestNo' },
    REPAIRORDER: { model: 'MST_Repair_Order', field: 'roNumber' },
    TYREORDER: { model: 'FLT_Tyre_Order_Transaction', field: 'orderNumber' },
};

utils.generatePrefixNumber = async function ({typeId, branchId, clientId, companyId, model, table, targetModel, targetTable, field, fieldName, targetField, tx} = {}) {
    const prismaClient = tx || prisma;
        let prefixMaster = await prismaClient.MST_ADM_DOC_Number.findFirst({
        where: { typeId, clientId, companyId }
    });

    if (!prefixMaster) {
        throw AppError.notFound("Prefix master not configured for this type/client.");
    }

    const now = new Date();
    const prefix = prefixMaster.prefix || "";

    let branchCode = "";
    if (prefixMaster.branch) {
        if (!branchId) throw AppError.badRequest("branchId is required to generate prefix number for this document type.");
        const branch = await prismaClient.MST_ADM_Branch.findUnique({ where: { id: branchId } });
        if (!branch) throw AppError.notFound("Branch not found for the given branchId.");
        branchCode = branch.branchCode || "";
    }

    const lastUpdated = prefixMaster.updateAt ? new Date(prefixMaster.updateAt) : null;
    const format = prefixMaster.dateFormat || `${prefixMaster.year || ""}${prefixMaster.month || ""}${prefixMaster.day || ""}`;
    const frequency = String(prefixMaster.frequency || "").toUpperCase();

    let resetLevel = null;
    if (frequency === "DAILY" || frequency === "DAY" || prefixMaster.day === "DD" || format.includes("DD")) {
        resetLevel = "DAY";
    } else if (frequency === "MONTHLY" || frequency === "MONTH" || prefixMaster.month === "MM" || prefixMaster.month === "MOM" || format.includes("MM") || format.includes("MOM")) {
        resetLevel = "MONTH";
    } else if (frequency === "YEARLY" || frequency === "YEAR" || prefixMaster.year === "YYYY" || prefixMaster.year === "YY" || format.includes("YYYY") || format.includes("YY")) {
        resetLevel = "YEAR";
    }

    let shouldReset = false;
    if (lastUpdated && resetLevel) {
        if (resetLevel === "DAY") {
            shouldReset =
                now.getDate() !== lastUpdated.getDate() ||
                now.getMonth() !== lastUpdated.getMonth() ||
                now.getFullYear() !== lastUpdated.getFullYear();
        } else if (resetLevel === "MONTH") {
            shouldReset =
                now.getMonth() !== lastUpdated.getMonth() ||
                now.getFullYear() !== lastUpdated.getFullYear();
        } else if (resetLevel === "YEAR") {
            shouldReset = now.getFullYear() !== lastUpdated.getFullYear();
        }
    }

    let sequence = shouldReset ? (Number(prefixMaster.startNumber) || 1) : (Number(prefixMaster.currentNumber) || 1);

    let docTypeCodeValue = prefixMaster.type?.codeValue;
    if (!docTypeCodeValue && typeId) {
        const docTypeRec = await prismaClient.MST_GBL_GeneralCode.findUnique({
            where: { id: typeId },
            select: { codeValue: true }
        });
        docTypeCodeValue = docTypeRec?.codeValue;
    }

    const normalizedTypeCode = String(docTypeCodeValue || "").toUpperCase().replace(/[^A-Z]/g, "");
    const targetMap = DOC_TYPE_MODEL_MAP[normalizedTypeCode];

    const targetModelName = targetModel || model || table || targetTable || targetMap?.model;
    const targetFieldName = targetField || field || fieldName || targetMap?.field;

    const getPrismaModelDelegate = (client, name) => {
        if (!client || !name) return null;
        try {
            if (client[name]) return client[name];
        } catch (_) {}

        const candidates = [
            name,
            String(name).trim(),
            'OPS_ST_Ticket',
            'OPS_SupportTicket',
        ];

        for (const c of candidates) {
            try {
                if (client[c]) return client[c];
            } catch (_) {}
        }
        return null;
    };

    const modelDelegate = getPrismaModelDelegate(prismaClient, targetModelName);

    let finalNumber = "";
    let attempts = 0;
    const maxAttempts = 1000;

    while (attempts < maxAttempts) {
        if (Number.isFinite(Number(prefixMaster.endNumber)) && sequence > Number(prefixMaster.endNumber)) {
            throw AppError.unprocessable("Prefix number range exhausted. Please renew this prefix config to continue or create a new one.");
        }

        const safePadding = Number.isFinite(prefixMaster.padding) ? prefixMaster.padding : 4;
        const paddedNumber = String(sequence).padStart(safePadding, "0");

        let dateStr = "";
        if (prefixMaster.julianDate) {
            dateStr = String(Math.floor(julian.toJulianDay(now)));
        } else if (prefixMaster.dateFormat) {
            let dd   = String(now.getDate()).padStart(2, "0");
            let mm   = String(now.getMonth() + 1).padStart(2, "0");
            let yyyy = String(now.getFullYear());
            let yy   = yyyy.slice(-2);
            const monthNames = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
            let mom  = monthNames[now.getMonth()];
            dateStr  = prefixMaster.dateFormat
                .replace("DD", dd).replace("MM", mm)
                .replace("YYYY", yyyy).replace("YY", yy).replace("MOM", mom);
            dateStr  = dateStr.replace(/[^a-zA-Z0-9]/g, "");
        } else {
            if (prefixMaster.day === "DD") dateStr += String(now.getDate()).padStart(2, "0");
            if (prefixMaster.month === "MM") dateStr += String(now.getMonth() + 1).padStart(2, "0");
            else if (prefixMaster.month === "MOM") {
                const monthNames = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
                dateStr += monthNames[now.getMonth()];
            }
            if (prefixMaster.year === "YYYY") dateStr += String(now.getFullYear());
            else if (prefixMaster.year === "YY") dateStr += String(now.getFullYear()).slice(-2);
            else if (prefixMaster.year === "YYYY-YY") dateStr += `${now.getFullYear()}-${String(now.getFullYear()).slice(-2)}`;
        }

        finalNumber =
            prefix +
            (branchCode ? branchCode : "") +
            (dateStr ? dateStr : "") +
            paddedNumber +
            (prefixMaster.suffix ? prefixMaster.suffix : "");

        if (modelDelegate && targetFieldName) {
            const existingRecord = await modelDelegate.findFirst({
                where: {
                    [targetFieldName]: finalNumber,
                },
                select: { id: true }
            });

            if (existingRecord) {
                sequence += 1;
                attempts += 1;
                continue;
            }
        }
        break;
    }

    await prismaClient.MST_ADM_DOC_Number.update({
        where: { id: prefixMaster.id },
        data: {
            currentNumber: sequence + 1,
            updateAt: now
        }
    });

    return finalNumber;
};

utils.getFinalStatusId = async function (
    tx,
    currentStatusId,
    submit,
    statusId,
    options = {}
) {
    const { allowedUpdateInApproval = false, codeType = 'Status', skipWorkflowBlocks = false } = options;

    const statuses = await tx.MST_GBL_GeneralCode.findMany({
        where: {
            codeValue: {
                in: [
                    'Draft',
                    'Submitted',
                    'Rejected',
                    'Approved',
                    'Created',
                    'Partially Approved'
                ]
            },
            codeType
        }
    });

    const statusMap = Object.fromEntries(
        statuses.map(s => [s.codeValue, s.id])
    );

    const {
        Draft: draftId,
        Submitted: submittedId,
        Rejected: rejectedId,
        Approved: approvedId,
        Created: createdId,
        "Partially Approved": partiallyApprovedId
    } = statusMap;

    if (!skipWorkflowBlocks) {
        if (currentStatusId === submittedId || currentStatusId === partiallyApprovedId) {
            throw AppError.unprocessable("You cannot update because the record is in workflow Process.");
        }
        if (currentStatusId === approvedId && !allowedUpdateInApproval) {
            throw AppError.unprocessable("You cannot update because your document is approved.");
        }
        if (currentStatusId === rejectedId && !allowedUpdateInApproval) {
            throw AppError.unprocessable("You cannot update because the record is rejected.");
        }
    }

    if (submit && [draftId, rejectedId, createdId, approvedId, submittedId, partiallyApprovedId].includes(currentStatusId)) {
        return submittedId;
    }
    if (statusId) return statusId;

    return currentStatusId;
};

utils.generateBidNumber = async (tx, codeValue, branchId, clientId, companyId) => {
    const prefixType = await tx.MST_GBL_GeneralCode.findFirst({
        where: {
            codeType: "DocumentType",
            codeValue
        }
    });

    if (!prefixType)
        throw AppError.notFound(`Prefix type for ${codeValue} not found`);

    return await utils.generatePrefixNumber({
        typeId: prefixType.id,
        branchId,
        clientId,
        companyId,
        tx
    });
};

utils.updateGPSCurrentTripStatus = async function (tx, vehicleNumber, trip) {
    if (!vehicleNumber) return;

    await tx.GPS_Vehicle_Current_Status.updateMany({
        where: {
            vehicleNumber,
            ...(trip.clientId ? { clientId: Number(trip.clientId) } : {}),
        },
        data: {
            tripId:        trip.id            || null,
            tripNumber:    trip.tripNumber    || null,
            tripSheetNumber: trip.tripSheetNumber || null,
            tripSource:    trip.source        || null,
            tripDest:      trip.destination   || null,
            tripStatus:    trip.statusValue   || null,
            driverName:    trip.driverName    || null,
            driverContact: trip.driverContact || null,
        }
    });
};

utils.updateGPSCurrentVehicleStatus = async function (tx, vehicleNumber, vehicle) {
    if (!vehicleNumber) return;

    const existing = await tx.GPS_Vehicle_Current_Status.findFirst({
        where: {
            vehicleNumber,
            ...(vehicle.clientId ? { clientId: Number(vehicle.clientId) } : {}),
        }
    });

    if (!existing) return;

    await tx.GPS_Vehicle_Current_Status.updateMany({
        where: {
            vehicleNumber,
            ...(vehicle.clientId ? { clientId: Number(vehicle.clientId) } : {}),
        },
        data: {
            vehicleStatus: vehicle.statusValue   || null,
            ownershipType: vehicle.ownershipType || null,
            vehicleType:   vehicle.vehicleType   || null,
            segment:       vehicle.segment       || null,
            fleetTraffic:  vehicle.fleetTraffic  || null,
        }
    });
};

module.exports = utils;


 


