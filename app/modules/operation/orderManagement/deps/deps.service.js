'use strict';

const prisma = require('../../../../shared/prisma/prisma');
const commonUtil = require('../../../../shared/helpers/commonUtil');
const AppError = require('../../../../shared/errors/AppError');

const depsService = {};

/**
 * Resolves or creates a GeneralCode ID for a DEPS codeType
 */
async function resolveDepsGeneralCode(db, { clientId, companyId, codeType, preferredValue }) {
    let gc = await db.MST_GBL_GeneralCode.findFirst({
        where: {
            codeType,
            ...(preferredValue ? { codeValue: { equals: preferredValue, mode: 'insensitive' } } : {}),
            deleted: false,
            isActive: true,
        },
        select: { id: true, codeValue: true }
    });

    if (!gc) {
        gc = await db.MST_GBL_GeneralCode.findFirst({
            where: { codeType, deleted: false, isActive: true },
            select: { id: true, codeValue: true }
        });
    }

    if (!gc) {
        const codeValue = preferredValue || 'Open';
        gc = await db.MST_GBL_GeneralCode.create({
            data: {
                codeType,
                codeValue,
                description: `${codeType} - ${codeValue}`,
                clientId: clientId || 1000,
                companyId: companyId || null,
                createdBy: 'System',
                createdById: 'System',
                createdByRole: 'System',
                isActive: true,
                deleted: false,
            },
            select: { id: true, codeValue: true }
        });
    }

    return gc.id;
}

/**
 * Upserts DEPS Incidents (updates existing incidents if id present, creates new incidents if id absent)
 * and recalculates header totals (totalIncidents, totalClaimAmount).
 */
async function upsertDepsIncidents(tx, depsHeader, incidentItems, { clientId, companyId, user, fallbackPayload = {}, replaceIncidents = false }) {
    const createdBy = user?.name || 'System';
    const createdById = user?.id || 'System';
    const createdByRole = user?.role || 'System';

    if (replaceIncidents) {
        const incomingIds = (incidentItems || [])
            .map(item => item && item.id)
            .filter(id => id && id !== 'null' && id !== 'undefined');

        const existingDbIncidents = await tx.OM_DEPS_Incident.findMany({
            where: { depsCaseId: depsHeader.id },
            select: { id: true }
        });

        const idsToDelete = existingDbIncidents
            .map(inc => inc.id)
            .filter(id => !incomingIds.includes(id));

        if (idsToDelete.length > 0) {
            await tx.OM_DEPS_Incident_Responsible_Person.deleteMany({
                where: {
                    depsIncidentId: { in: idsToDelete }
                }
            });

            await tx.OM_DEPS_Incident.deleteMany({
                where: {
                    id: { in: idsToDelete }
                }
            });
        }
    }

    const defaultIncidentStatusId = await resolveDepsGeneralCode(tx, {
        clientId,
        companyId,
        codeType: 'DepsIncidentStatus',
        preferredValue: 'Open'
    });

    const processedIncidents = [];

    for (const item of incidentItems) {
        const rawInputType = item.depsType || item.depsTypeId || fallbackPayload.depsType || 'Damage';
        let resolvedDepsType = 'Damage';

        if (rawInputType) {
            const rawStr = String(rawInputType).trim();
            if (rawStr.length > 25 && rawStr.includes('-')) {
                const gc = await tx.MST_GBL_GeneralCode.findFirst({
                    where: { id: rawStr },
                    select: { codeValue: true, description: true }
                });
                const gcVal = gc?.codeValue || gc?.description || 'Damage';
                resolvedDepsType = ['prefilage', 'pilferage'].includes(gcVal.toLowerCase())
                    ? 'Pilferage'
                    : (['shortage', 'excess', 'damage'].includes(gcVal.toLowerCase())
                        ? (gcVal.charAt(0).toUpperCase() + gcVal.slice(1).toLowerCase())
                        : 'Damage');
            } else {
                resolvedDepsType = ['prefilage', 'pilferage'].includes(rawStr.toLowerCase())
                    ? 'Pilferage'
                    : (['shortage', 'excess', 'damage'].includes(rawStr.toLowerCase())
                        ? (rawStr.charAt(0).toUpperCase() + rawStr.slice(1).toLowerCase())
                        : 'Damage');
            }
        }

        const incPkgQty = item.incidentPkgQty !== undefined
            ? Number(item.incidentPkgQty)
            : (fallbackPayload.incidentPkgQty !== undefined ? Number(fallbackPayload.incidentPkgQty) : 1);

        let incPkgNos = null;
        if (item.packageNumbers !== undefined && item.packageNumbers !== null) {
            if (Array.isArray(item.packageNumbers)) {
                incPkgNos = item.packageNumbers;
            } else if (typeof item.packageNumbers === 'string') {
                const trimmed = item.packageNumbers.trim();
                if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
                    try {
                        const parsed = JSON.parse(trimmed);
                        incPkgNos = Array.isArray(parsed) ? parsed : [parsed];
                    } catch (e) {
                        incPkgNos = trimmed ? [trimmed] : [];
                    }
                } else {
                    incPkgNos = trimmed ? [trimmed] : [];
                }
            } else {
                incPkgNos = [item.packageNumbers];
            }
        } else if (fallbackPayload.packageNumbers !== undefined && fallbackPayload.packageNumbers !== null) {
            incPkgNos = Array.isArray(fallbackPayload.packageNumbers) ? fallbackPayload.packageNumbers : [fallbackPayload.packageNumbers];
        }

        const incStatusId = item.depsIncidentStatusId || defaultIncidentStatusId;

        let existingIncident = null;
        if (item.id && item.id !== 'null' && item.id !== 'undefined') {
            existingIncident = await tx.OM_DEPS_Incident.findFirst({
                where: {
                    id: item.id,
                    depsCaseId: depsHeader.id,
                }
            });
        }

        if (existingIncident) {
            const updated = await tx.OM_DEPS_Incident.update({
                where: { id: existingIncident.id },
                data: {
                    ...(item.depsIncidentStatusId ? { depsIncidentStatusId: item.depsIncidentStatusId } : {}),
                    ...(item.incidentLocation ? { incidentLocation: item.incidentLocation } : {}),
                    ...(item.incidentEvent ? { incidentEvent: item.incidentEvent } : {}),
                    ...(item.tripId !== undefined ? { tripId: item.tripId } : {}),
                    ...(item.vehicleId !== undefined ? { vehicleId: item.vehicleId } : {}),
                    ...(item.driverId !== undefined ? { driverId: item.driverId } : {}),
                    ...(item.incidentDateTime ? { incidentDateTime: new Date(item.incidentDateTime) } : {}),
                    ...(item.incidentReportingDateTime ? { incidentReportingDateTime: new Date(item.incidentReportingDateTime) } : {}),
                    ...(item.reportDate ? { reportDate: new Date(item.reportDate) } : {}),
                    ...(item.incidentDescription !== undefined ? { incidentDescription: item.incidentDescription } : {}),
                    ...(item.damageType !== undefined ? { damageType: item.damageType } : {}),
                    ...(item.damageSeverity !== undefined ? { damageSeverity: item.damageSeverity } : {}),
                    ...(item.damageRemark !== undefined ? { damageRemark: item.damageRemark } : {}),
                    ...(item.incidentReportedBy ? { incidentReportedBy: item.incidentReportedBy } : {}),
                    ...(item.customerRefNo !== undefined ? { customerRefNo: item.customerRefNo } : {}),
                    ...(item.incidentClaimAmount !== undefined ? { incidentClaimAmount: Number(item.incidentClaimAmount) } : {}),
                    depsType: resolvedDepsType,
                    ...(item.depsReasonId !== undefined ? { depsReasonId: item.depsReasonId } : {}),
                    ...(item.incidentPkgQty !== undefined ? { incidentPkgQty: incPkgQty } : {}),
                    ...(incPkgNos !== undefined ? { packageNumbers: incPkgNos } : {}),
                    ...(item.cnInvoiceQty !== undefined ? { cnInvoiceQty: item.cnInvoiceQty ? Number(item.cnInvoiceQty) : null } : {}),
                    ...(item.cnInvoiceValue !== undefined ? { cnInvoiceValue: item.cnInvoiceValue ? Number(item.cnInvoiceValue) : null } : {}),
                    ...(item.sealStatus !== undefined ? { sealStatus: item.sealStatus } : {}),
                    ...(item.insurance !== undefined ? { insurance: Boolean(item.insurance) } : {}),
                    ...(item.customerEvidence !== undefined ? { customerEvidence: item.customerEvidence } : {}),
                    ...(item.photosVideos !== undefined ? { photosVideos: item.photosVideos } : {}),
                    ...(item.podAttachmentUrl !== undefined ? { podAttachmentUrl: item.podAttachmentUrl } : {}),
                    ...(item.customerSignatureUrl !== undefined ? { customerSignatureUrl: item.customerSignatureUrl } : {}),
                    ...(item.driverRemarks !== undefined ? { driverRemarks: item.driverRemarks } : {}),
                    ...(item.supervisorRemarks !== undefined ? { supervisorRemarks: item.supervisorRemarks } : {}),
                    ...(item.gpsLocation !== undefined ? { gpsLocation: item.gpsLocation } : {}),
                    ...(item.assessedClaimAmount !== undefined ? { assessedClaimAmount: Number(item.assessedClaimAmount) } : {}),
                    ...(item.recoverySettledAmount !== undefined ? { recoverySettledAmount: Number(item.recoverySettledAmount) } : {}),
                    updateBy: createdBy,
                    updateAt: new Date(),
                }
            });
            processedIncidents.push(updated);
        } else {
            const depsIncidentNumber = await commonUtil.autoGenerateCode(
                'OM_DEPS_Incident',
                'INC',
                'depsIncidentNumber',
                clientId,
                companyId,
                tx
            );

            const created = await tx.OM_DEPS_Incident.create({
                data: {
                    depsCaseId: depsHeader.id,
                    depsIncidentNumber,
                    depsIncidentStatusId: incStatusId,
                    incidentLocation: item.incidentLocation || fallbackPayload.incidentLocation || 'Hub',
                    incidentEvent: item.incidentEvent || fallbackPayload.incidentEvent || 'Hub Inventory',
                    tripId: item.tripId || fallbackPayload.tripId || null,
                    vehicleId: item.vehicleId || fallbackPayload.vehicleId || null,
                    driverId: item.driverId || fallbackPayload.driverId || null,
                    incidentDateTime: item.incidentDateTime ? new Date(item.incidentDateTime) : (fallbackPayload.incidentDateTime ? new Date(fallbackPayload.incidentDateTime) : new Date()),
                    incidentReportingDateTime: item.incidentReportingDateTime ? new Date(item.incidentReportingDateTime) : new Date(),
                    reportDate: item.reportDate ? new Date(item.reportDate) : new Date(),
                    incidentDescription: item.incidentDescription || fallbackPayload.incidentDescription || 'Incident reported',
                    damageType: item.damageType || fallbackPayload.damageType || null,
                    damageSeverity: item.damageSeverity || fallbackPayload.damageSeverity || null,
                    damageRemark: item.damageRemark || fallbackPayload.damageRemark || null,
                    incidentReportedBy: item.incidentReportedBy || fallbackPayload.incidentReportedBy || 'Internal',
                    customerRefNo: item.customerRefNo || fallbackPayload.customerRefNo || null,
                    incidentClaimAmount: Number(item.incidentClaimAmount || 0),
                    depsType: resolvedDepsType,
                    depsReasonId: item.depsReasonId || fallbackPayload.depsReasonId || null,
                    incidentPkgQty: incPkgQty,
                    packageNumbers: incPkgNos,
                    cnInvoiceQty: item.cnInvoiceQty ? Number(item.cnInvoiceQty) : null,
                    cnInvoiceValue: item.cnInvoiceValue ? Number(item.cnInvoiceValue) : null,
                    sealStatus: item.sealStatus || null,
                    insurance: Boolean(item.insurance),
                    customerEvidence: item.customerEvidence || null,
                    photosVideos: item.photosVideos || null,
                    podAttachmentUrl: item.podAttachmentUrl || null,
                    customerSignatureUrl: item.customerSignatureUrl || null,
                    driverRemarks: item.driverRemarks || null,
                    supervisorRemarks: item.supervisorRemarks || null,
                    gpsLocation: item.gpsLocation || null,
                    companyId: companyId || depsHeader.companyId,
                    clientId: clientId || depsHeader.clientId,
                    createdBy,
                    createdById,
                    createdByRole,
                }
            });
            processedIncidents.push(created);
        }
    }

    // Recalculate totals on header
    const agg = await tx.OM_DEPS_Incident.aggregate({
        where: { depsCaseId: depsHeader.id },
        _count: { id: true },
        _sum: { incidentClaimAmount: true }
    });

    const updatedHeader = await tx.OM_DEPS_Header.update({
        where: { id: depsHeader.id },
        data: {
            totalIncidents: agg._count.id || 0,
            totalClaimAmount: agg._sum.incidentClaimAmount || 0,
            ...(fallbackPayload.remarks !== undefined ? { remarks: fallbackPayload.remarks } : {}),
            ...(fallbackPayload.depsCaseStatusId ? { depsCaseStatusId: fallbackPayload.depsCaseStatusId } : {}),
            ...(fallbackPayload.bookingRequestId ? { bookingRequestId: fallbackPayload.bookingRequestId } : {}),
            ...(fallbackPayload.bookingBranchId ? { bookingBranchId: fallbackPayload.bookingBranchId } : {}),
            ...(fallbackPayload.deliveryBranchId ? { deliveryBranchId: fallbackPayload.deliveryBranchId } : {}),
            ...(fallbackPayload.customerId ? { customerId: fallbackPayload.customerId } : {}),
            ...(fallbackPayload.consignorId ? { consignorId: fallbackPayload.consignorId } : {}),
            ...(fallbackPayload.consignorName ? { consignorName: fallbackPayload.consignorName } : {}),
            ...(fallbackPayload.consigneeId ? { consigneeId: fallbackPayload.consigneeId } : {}),
            ...(fallbackPayload.consigneeName ? { consigneeName: fallbackPayload.consigneeName } : {}),
            ...(fallbackPayload.totalSettledAmount !== undefined ? { totalSettledAmount: Number(fallbackPayload.totalSettledAmount) } : {}),
            updateBy: createdBy,
            updateAt: new Date(),
        },
        include: {
            incidents: true,
        }
    });

    return {
        depsHeader: updatedHeader,
        incidents: updatedHeader.incidents || processedIncidents,
        incident: (updatedHeader.incidents && updatedHeader.incidents[0]) || processedIncidents[0] || null,
    };
}

/**
 * Creates a new DEPS Header or appends a DEPS Incident to an existing DEPS Header for a CN
 */
depsService.createOrAddDepsIncident = async (db, params, user) => {
    const tx = db || prisma;
    const payload = params || {};
    const {
        cnId,
        gcId,
        bookingRequestId,
        branchId,
    } = payload;

    const targetCnId = cnId || gcId;
    if (!targetCnId) {
        throw AppError.badRequest('cnId is required for DEPS Case Creation');
    }

    // 1. Fetch CN / GC details
    const cn = await tx.OM_CN_Header.findUnique({
        where: { id: targetCnId },
        select: {
            id: true,
            gcNumber: true,
            bookingId: true,
            bookingBranchId: true,
            deliveryBranchId: true,
            customerId: true,
            consignorId: true,
            consignorName: true,
            consigneeId: true,
            consigneeName: true,
            clientId: true,
            companyId: true,
        }
    });

    if (!cn) {
        throw AppError.notFound(`CN with ID ${targetCnId} not found`);
    }

    const clientId = user?.clientId || cn.clientId || 1000;
    const companyId = user?.companyId || cn.companyId;
    const createdBy = user?.name || 'System';
    const createdById = user?.id || 'System';
    const createdByRole = user?.role || 'System';

    // 2. Check if DEPS Header already exists for this CN
    let depsHeader = await tx.OM_DEPS_Header.findFirst({
        where: {
            cnId: cn.id,
            ...(clientId ? { clientId: Number(clientId) } : {}),
            ...(companyId ? { companyId } : {}),
        }
    });

    if (!depsHeader) {
        depsHeader = await tx.OM_DEPS_Header.findFirst({
            where: { cnId: cn.id }
        });
    }

    const hasExplicitIncidentsArray = Array.isArray(payload.incidents);
    const incidentItems = hasExplicitIncidentsArray
        ? payload.incidents
        : [payload];

    const sumClaimAmount = incidentItems.reduce((acc, item) => acc + Number(item.incidentClaimAmount || 0), 0);

    const caseStatusId = await resolveDepsGeneralCode(tx, { clientId, companyId, codeType: 'DepsCaseStatus', preferredValue: 'Open' });

    if (!depsHeader) {
        // Create new DEPS Header
        const depsCaseNumber = await commonUtil.autoGenerateCode('OM_DEPS_Header', 'DEPS', 'depsCaseNumber', clientId, companyId, tx);

        depsHeader = await tx.OM_DEPS_Header.create({
            data: {
                depsCaseNumber,
                cnId: cn.id,
                bookingRequestId: payload.bookingRequestId || cn.bookingId || null,
                depsCaseStatusId: caseStatusId,
                bookingBranchId: payload.bookingBranchId || cn.bookingBranchId || branchId || user?.branchId,
                deliveryBranchId: payload.deliveryBranchId || cn.deliveryBranchId || branchId || user?.branchId,
                customerId: payload.customerId || cn.customerId || null,
                consignorId: payload.consignorId || cn.consignorId || null,
                consignorName: payload.consignorName || cn.consignorName || null,
                consigneeId: payload.consigneeId || cn.consigneeId || null,
                consigneeName: payload.consigneeName || cn.consigneeName || null,
                remarks: payload.remarks || null,
                totalClaimAmount: sumClaimAmount,
                totalIncidents: incidentItems.length,
                companyId: companyId || cn.companyId,
                clientId: clientId || cn.clientId,
                createdBy,
                createdById,
                createdByRole,
            }
        });
    }

    return await upsertDepsIncidents(tx, depsHeader, incidentItems, {
        clientId,
        companyId,
        user,
        fallbackPayload: payload,
        replaceIncidents: hasExplicitIncidentsArray,
    });
};

/**
 * Automatically checks for Shortage (LOAD & UNLOAD) and Excess (UNLOAD) during route segment events
 */
depsService.checkAndCreateRouteSegmentDeps = async (db, { segment, eventType, operationItems, tripId, user }) => {
    const tx = db || prisma;
    if (!Array.isArray(operationItems) || operationItems.length === 0) return;

    const isLoad = ["LOAD", "LOAD_START", "LOAD_END"].includes(eventType);
    const isUnload = ["UNLOAD", "UNLOAD_START", "UNLOAD_END"].includes(eventType);
    if (!isLoad && !isUnload) return;

    for (const item of operationItems) {
        if (!item.cnNumber) continue;

        const cn = await tx.OM_CN_Header.findFirst({
            where: {
                gcNumber: String(item.cnNumber).trim(),
                ...(user?.clientId ? { clientId: Number(user.clientId) } : {}),
            },
            select: {
                id: true,
                gcNumber: true,
                bookingId: true,
                totalPackages: true,
                shipmentDetails: {
                    select: {
                        id: true,
                        totalPackages: true,
                        serials: {
                            select: {
                                id: true,
                                ghuid: true,
                                serialNo: true,
                                ghu: { select: { id: true, code: true } }
                            }
                        },
                        labelSerials: {
                            select: {
                                id: true,
                                ghuid: true,
                                serialNo: true,
                                ghu: { select: { id: true, code: true } }
                            }
                        }
                    }
                }
            }
        });

        if (!cn) {
            throw AppError.notFound(`CN record not found for CN number '${item.cnNumber}'`);
        }

        const expectedSerialsMap = new Map();
        let expectedPackageCount = Number(cn.totalPackages || 0);

        if (Array.isArray(cn.shipmentDetails) && cn.shipmentDetails.length > 0) {
            let goodsPkgSum = 0;
            for (const detail of cn.shipmentDetails) {
                goodsPkgSum += Number(detail.totalPackages || 0);
                if (Array.isArray(detail.serials)) {
                    for (const s of detail.serials) {
                        const serialKey = String(s.serialNo || s.ghu?.code || s.ghuid || s.id).trim();
                        if (serialKey) expectedSerialsMap.set(serialKey, s);
                    }
                }
            }
            if (goodsPkgSum > 0) {
                expectedPackageCount = goodsPkgSum;
            }
        }

        const expectedCount = expectedSerialsMap.size > 0 ? expectedSerialsMap.size : expectedPackageCount;

        const providedGhus = Array.isArray(item.ghus) ? item.ghus : [];
        const providedGhuNumbers = providedGhus
            .map(g => String(g.serialNo || g.ghuNumber || g.ghuId || '').trim())
            .filter(Boolean);

        const rawQty = item.qty !== null && item.qty !== undefined
            ? item.qty
            : (item.unloadQty !== undefined ? item.unloadQty : (item.loadQty !== undefined ? item.loadQty : null));

        const actualCount = providedGhuNumbers.length > 0
            ? providedGhuNumbers.length
            : (rawQty !== null && rawQty !== undefined && rawQty !== '' ? Number(rawQty) : 0);

        if (isLoad) {
            // LOAD event: check for SHORTAGE or EXCESS
            if (expectedCount > 0 && actualCount < expectedCount) {
                const missingQty = expectedCount - actualCount;
                let missingGHUs = [];
                if (providedGhuNumbers.length > 0 && expectedSerialsMap.size > 0) {
                    const providedSet = new Set(providedGhuNumbers);
                    missingGHUs = [...expectedSerialsMap.keys()].filter(k => !providedSet.has(k));
                }

                await depsService.createOrAddDepsIncident(tx, {
                    cnId: cn.id,
                    bookingRequestId: cn.bookingId,
                    incidentLocation: 'Trip',
                    incidentEvent: 'Loading',
                    tripId,
                    depsType: 'Shortage',
                    incidentPkgQty: missingQty,
                    packageNumbers: missingGHUs.length ? missingGHUs : (providedGhuNumbers.length ? providedGhuNumbers : null),
                    incidentDescription: `Automatic Shortage detected during Load event (Expected: ${expectedCount}, Loaded: ${actualCount})`,
                    incidentDateTime: item.eventDateTime || item.loadDateTime || new Date(),
                    branchId: segment?.branchId || user?.branchId,
                }, user);
            } else if (actualCount > expectedCount) {
                const excessQty = actualCount - expectedCount;
                let excessGHUs = [];
                if (providedGhuNumbers.length > 0 && expectedSerialsMap.size > 0) {
                    excessGHUs = providedGhuNumbers.filter(k => !expectedSerialsMap.has(k));
                }

                await depsService.createOrAddDepsIncident(tx, {
                    cnId: cn.id,
                    bookingRequestId: cn.bookingId,
                    incidentLocation: 'Trip',
                    incidentEvent: 'Loading',
                    tripId,
                    depsType: 'Excess',
                    incidentPkgQty: excessQty,
                    packageNumbers: excessGHUs.length ? excessGHUs : (providedGhuNumbers.length ? providedGhuNumbers : null),
                    incidentDescription: `Automatic Excess detected during Load event (Expected: ${expectedCount}, Loaded: ${actualCount})`,
                    incidentDateTime: item.eventDateTime || item.loadDateTime || new Date(),
                    branchId: segment?.branchId || user?.branchId,
                }, user);
            }
        } else if (isUnload) {
            // UNLOAD event: check for SHORTAGE or EXCESS
            if (expectedCount > 0 && actualCount < expectedCount) {
                const missingQty = expectedCount - actualCount;
                let missingGHUs = [];
                if (providedGhuNumbers.length > 0 && expectedSerialsMap.size > 0) {
                    const providedSet = new Set(providedGhuNumbers);
                    missingGHUs = [...expectedSerialsMap.keys()].filter(k => !providedSet.has(k));
                }

                await depsService.createOrAddDepsIncident(tx, {
                    cnId: cn.id,
                    bookingRequestId: cn.bookingId,
                    incidentLocation: 'Trip',
                    incidentEvent: 'Unloading',
                    tripId,
                    depsType: 'Shortage',
                    incidentPkgQty: missingQty,
                    packageNumbers: missingGHUs.length ? missingGHUs : (providedGhuNumbers.length ? providedGhuNumbers : null),
                    incidentDescription: `Automatic Shortage detected during Unload event (Expected: ${expectedCount}, Unloaded: ${actualCount})`,
                    incidentDateTime: item.eventDateTime || item.unloadDateTime || new Date(),
                    branchId: segment?.branchId || user?.branchId,
                }, user);
            } else if (actualCount > expectedCount) {
                const excessQty = actualCount - expectedCount;
                let excessGHUs = [];
                if (providedGhuNumbers.length > 0 && expectedSerialsMap.size > 0) {
                    excessGHUs = providedGhuNumbers.filter(k => !expectedSerialsMap.has(k));
                }

                await depsService.createOrAddDepsIncident(tx, {
                    cnId: cn.id,
                    bookingRequestId: cn.bookingId,
                    incidentLocation: 'Trip',
                    incidentEvent: 'Unloading',
                    tripId,
                    depsType: 'Excess',
                    incidentPkgQty: excessQty,
                    packageNumbers: excessGHUs.length ? excessGHUs : (providedGhuNumbers.length ? providedGhuNumbers : null),
                    incidentDescription: `Automatic Excess detected during Unload event (Expected: ${expectedCount}, Unloaded: ${actualCount})`,
                    incidentDateTime: item.eventDateTime || item.unloadDateTime || new Date(),
                    branchId: segment?.branchId || user?.branchId,
                }, user);
            }
        }
    }
};

/**
 * Updates an existing DEPS Incident or Header
 */
depsService.updateDepsIncident = async (db, id, updatePayload, user) => {
    const tx = db || prisma;
    const payload = updatePayload || {};
    const targetId = id || payload.id || payload.depsCaseId || payload.depsHeaderId || payload.cnId;
    if (!targetId) throw AppError.badRequest('id or cnId is required to update DEPS record');

    const clientId = user?.clientId || 1000;
    const companyId = user?.companyId;

    // 1. If payload has incidents array, sync all incidents on the DEPS case
    if (Array.isArray(payload.incidents)) {
        let depsHeader = await tx.OM_DEPS_Header.findUnique({
            where: { id: targetId }
        });

        if (!depsHeader) {
            const inc = await tx.OM_DEPS_Incident.findUnique({
                where: { id: targetId },
                include: { depsCase: true }
            });
            if (inc?.depsCase) {
                depsHeader = inc.depsCase;
            }
        }

        if (!depsHeader) {
            depsHeader = await tx.OM_DEPS_Header.findFirst({
                where: {
                    OR: [
                        { cnId: targetId },
                        ...(payload.cnId ? [{ cnId: payload.cnId }] : [])
                    ]
                }
            });
        }

        if (depsHeader) {
            return await upsertDepsIncidents(tx, depsHeader, payload.incidents, {
                clientId: depsHeader.clientId || clientId,
                companyId: depsHeader.companyId || companyId,
                user,
                fallbackPayload: payload,
                replaceIncidents: true,
            });
        }

        // If no DEPS header found at all, create it!
        if (payload.cnId || targetId) {
            return await depsService.createOrAddDepsIncident(tx, { ...payload, cnId: payload.cnId || targetId }, user);
        }
    }

    // 2. Single incident update
    const incident = await tx.OM_DEPS_Incident.findUnique({
        where: { id: targetId },
        include: { depsCase: true }
    });

    if (incident) {
        const {
            incidentDescription,
            damageType,
            damageSeverity,
            damageRemark,
            incidentClaimAmount,
            depsType,
            depsIncidentStatusId,
            depsReasonId,
            incidentPkgQty,
            packageNumbers,
            photosVideos,
            customerEvidence,
            assessedClaimAmount,
            recoverySettledAmount,
            driverRemarks,
            supervisorRemarks,
            investigatorId,
            investigatorName,
            investigationFindingId,
            investigationFindingRemarks,
            recoverySettlementModeId,
            responsiblePersons,
        } = payload;

        let resolvedFindingId = investigationFindingId;
        if (resolvedFindingId && String(resolvedFindingId).trim().length < 25) {
            resolvedFindingId = await resolveDepsGeneralCode(tx, {
                clientId: incident.clientId,
                companyId: incident.companyId,
                codeType: 'DepsInvestigationFinding',
                preferredValue: resolvedFindingId
            });
        }

        let resolvedModeId = recoverySettlementModeId;
        if (resolvedModeId && String(resolvedModeId).trim().length < 25) {
            resolvedModeId = await resolveDepsGeneralCode(tx, {
                clientId: incident.clientId,
                companyId: incident.companyId,
                codeType: 'DepsSettlementMode',
                preferredValue: resolvedModeId
            });
        }

        let resolvedInvestigatorName = investigatorName;
        if (investigatorId && !resolvedInvestigatorName) {
            const u = await tx.MST_ADM_User.findFirst({ where: { id: investigatorId }, select: { name: true } });
            if (u) resolvedInvestigatorName = u.name;
        }

        const updatedIncident = await tx.OM_DEPS_Incident.update({
            where: { id: targetId },
            data: {
                ...(incidentDescription ? { incidentDescription } : {}),
                ...(damageType ? { damageType } : {}),
                ...(damageSeverity ? { damageSeverity } : {}),
                ...(damageRemark ? { damageRemark } : {}),
                ...(incidentClaimAmount !== undefined ? { incidentClaimAmount: Number(incidentClaimAmount) } : {}),
                ...(depsType ? { depsType } : {}),
                ...(depsIncidentStatusId ? { depsIncidentStatusId } : {}),
                ...(depsReasonId ? { depsReasonId } : {}),
                ...(incidentPkgQty !== undefined ? { incidentPkgQty: Number(incidentPkgQty) } : {}),
                ...(packageNumbers ? { packageNumbers } : {}),
                ...(photosVideos ? { photosVideos } : {}),
                ...(customerEvidence ? { customerEvidence } : {}),
                ...(assessedClaimAmount !== undefined ? { assessedClaimAmount: Number(assessedClaimAmount) } : {}),
                ...(recoverySettledAmount !== undefined ? { recoverySettledAmount: Number(recoverySettledAmount) } : {}),
                ...(driverRemarks ? { driverRemarks } : {}),
                ...(supervisorRemarks ? { supervisorRemarks } : {}),
                ...(investigatorId !== undefined ? { investigatorId: investigatorId || null } : {}),
                ...(resolvedInvestigatorName !== undefined ? { investigatorName: resolvedInvestigatorName || null } : {}),
                ...(resolvedFindingId !== undefined ? { investigationFindingId: resolvedFindingId || null } : {}),
                ...(investigationFindingRemarks !== undefined ? { investigationFindingRemarks } : {}),
                ...(resolvedModeId !== undefined ? { recoverySettlementModeId: resolvedModeId || null } : {}),
                updateBy: user?.name || 'System',
                updateAt: new Date(),
            }
        });

        // Sync responsible persons if provided
        if (Array.isArray(responsiblePersons)) {
            const incomingIds = responsiblePersons.map(r => r && r.id).filter(Boolean);
            await tx.OM_DEPS_Incident_Responsible_Person.deleteMany({
                where: {
                    depsIncidentId: incident.id,
                    ...(incomingIds.length > 0 ? { id: { notIn: incomingIds } } : {})
                }
            });

            for (const rp of responsiblePersons) {
                let roleName = rp.roleName;
                if (!roleName && rp.roleId) {
                    const r = await tx.MST_GBL_Role.findFirst({ where: { id: rp.roleId }, select: { role: true } });
                    roleName = r?.role || null;
                }
                let userName = rp.userName;
                if (!userName && rp.userId) {
                    const u = await tx.MST_ADM_User.findFirst({ where: { id: rp.userId }, select: { name: true } });
                    userName = u?.name || null;
                }

                const recPercentage = Number(rp.recoveryPercentage || 0);
                let recAmount = Number(rp.recoveryAmount || 0);
                if (!recAmount && recPercentage > 0 && recoverySettledAmount) {
                    recAmount = (Number(recoverySettledAmount) * recPercentage) / 100;
                }

                const rpData = {
                    roleId: rp.roleId || null,
                    roleName: roleName || null,
                    userId: rp.userId || null,
                    userName: userName || null,
                    recoveryPercentage: recPercentage,
                    recoveryAmount: recAmount,
                    remarks: rp.remarks || null,
                    updateBy: user?.name || 'System',
                    updateAt: new Date(),
                };

                let existingRow = null;
                if (rp.id) {
                    existingRow = await tx.OM_DEPS_Incident_Responsible_Person.findFirst({
                        where: { id: rp.id, depsIncidentId: incident.id }
                    });
                }

                if (existingRow) {
                    await tx.OM_DEPS_Incident_Responsible_Person.update({
                        where: { id: existingRow.id },
                        data: rpData
                    });
                } else {
                    await tx.OM_DEPS_Incident_Responsible_Person.create({
                        data: {
                            depsIncidentId: incident.id,
                            ...rpData,
                            companyId: incident.companyId,
                            clientId: incident.clientId,
                            createdBy: user?.name || 'System',
                            createdById: user?.id || 'System',
                            createdByRole: user?.role || 'System',
                        }
                    });
                }
            }
        }

        if (incidentClaimAmount !== undefined || recoverySettledAmount !== undefined) {
            const agg = await tx.OM_DEPS_Incident.aggregate({
                where: { depsCaseId: incident.depsCaseId },
                _sum: { incidentClaimAmount: true, recoverySettledAmount: true }
            });

            await tx.OM_DEPS_Header.update({
                where: { id: incident.depsCaseId },
                data: {
                    ...(incidentClaimAmount !== undefined ? { totalClaimAmount: agg._sum.incidentClaimAmount || 0 } : {}),
                    ...(recoverySettledAmount !== undefined ? { totalSettledAmount: agg._sum.recoverySettledAmount || 0 } : {}),
                    updateBy: user?.name || 'System',
                    updateAt: new Date(),
                }
            });
        }

        return { incident: updatedIncident };
    }

    // 3. Single header update
    let depsHeader = await tx.OM_DEPS_Header.findUnique({
        where: { id: targetId }
    });

    if (!depsHeader && payload.cnId) {
        depsHeader = await tx.OM_DEPS_Header.findFirst({
            where: { cnId: payload.cnId }
        });
    }

    if (depsHeader) {
        const { depsCaseStatusId, remarks, totalSettledAmount } = payload;

        const updatedHeader = await tx.OM_DEPS_Header.update({
            where: { id: depsHeader.id },
            data: {
                ...(depsCaseStatusId ? { depsCaseStatusId } : {}),
                ...(remarks ? { remarks } : {}),
                ...(totalSettledAmount !== undefined ? { totalSettledAmount: Number(totalSettledAmount) } : {}),
                updateBy: user?.name || 'System',
                updateAt: new Date(),
            }
        });

        return { depsHeader: updatedHeader };
    }

    throw AppError.notFound(`DEPS Record with ID ${targetId} not found`);
};

/**
 * Fetches DEPS Header & selected Incident details for Incident Investigation
 * Display:
 * - DEPS Incident#
 * - DEPS Case#
 * - CN#
 * - BR#
 * - Customer
 * - Investigator Name & User id
 * - Investigation Finding (Quick Code)
 * - Incident or Claim Amount
 * - Recovery / Settled Amount
 * - Recovery / Customer Settlement Mode (Quick Code)
 * - Responsible Persons (Multiple row table)
 */
depsService.getInvestigationDetails = async (db, params = {}, user = {}) => {
    const tx = db || prisma;
    const clientId = user?.clientId;
    const companyId = user?.companyId;

    const rawId = params.depsIncidentId || params.incidentId || params.depsCaseId || params.caseId || params.id || params.depsIncidentNumber || params.depsCaseNumber || params.cnId || params.cnNumber;

    if (!rawId) {
        throw AppError.badRequest('Incident ID/Number, Case ID/Number, or CN is required');
    }

    const targetStr = String(rawId).trim();

    // 1. Try finding by incident ID or depsIncidentNumber
    let incident = await tx.OM_DEPS_Incident.findFirst({
        where: {
            OR: [
                { id: targetStr },
                { depsIncidentNumber: targetStr },
                { depsIncidentNumber: { equals: targetStr, mode: 'insensitive' } }
            ],
            ...(clientId ? { clientId: Number(clientId) } : {}),
            ...(companyId ? { companyId } : {}),
        },
        include: {
            depsCase: {
                include: {
                    cn: true,
                    bookingRequest: true,
                    customer: true,
                    bookingBranch: true,
                    deliveryBranch: true,
                    depsCaseStatus: true,
                    consignor: true,
                    consignee: true,
                }
            },
            investigationFinding: true,
            recoverySettlementMode: true,
            depsIncidentStatus: true,
            depsReason: true,
            trip: { select: { id: true, tripNumber: true } },
            vehicle: { select: { id: true, vehicleNumber: true } },
            driver: { select: { id: true, name: true, code: true, mobile: true } },
            responsiblePersons: {
                orderBy: { createdAt: 'asc' }
            }
        }
    });

    let depsHeader = null;

    if (incident) {
        depsHeader = incident.depsCase;
    } else {
        // 2. Try finding by DEPS Case ID or Case Number
        depsHeader = await tx.OM_DEPS_Header.findFirst({
            where: {
                OR: [
                    { id: targetStr },
                    { depsCaseNumber: targetStr },
                    { depsCaseNumber: { equals: targetStr, mode: 'insensitive' } }
                ],
                ...(clientId ? { clientId: Number(clientId) } : {}),
                ...(companyId ? { companyId } : {}),
            },
            include: {
                cn: true,
                bookingRequest: true,
                customer: true,
                bookingBranch: true,
                deliveryBranch: true,
                depsCaseStatus: true,
                consignor: true,
                consignee: true,
                incidents: {
                    include: {
                        investigationFinding: true,
                        recoverySettlementMode: true,
                        depsIncidentStatus: true,
                        depsReason: true,
                        responsiblePersons: {
                            orderBy: { createdAt: 'asc' }
                        }
                    },
                    orderBy: { createdAt: 'asc' }
                }
            }
        });

        // 3. Try finding by CN ID or GC Number
        if (!depsHeader) {
            const cn = await tx.OM_CN_Header.findFirst({
                where: {
                    OR: [
                        { id: targetStr },
                        { gcNumber: targetStr },
                        { gcNumber: { equals: targetStr, mode: 'insensitive' } }
                    ],
                    ...(clientId ? { clientId: Number(clientId) } : {}),
                },
                select: { id: true }
            });

            if (cn) {
                depsHeader = await tx.OM_DEPS_Header.findFirst({
                    where: {
                        cnId: cn.id,
                        ...(clientId ? { clientId: Number(clientId) } : {}),
                        ...(companyId ? { companyId } : {}),
                    },
                    include: {
                        cn: true,
                        bookingRequest: true,
                        customer: true,
                        bookingBranch: true,
                        deliveryBranch: true,
                        depsCaseStatus: true,
                        consignor: true,
                        consignee: true,
                        incidents: {
                            include: {
                                investigationFinding: true,
                                recoverySettlementMode: true,
                                depsIncidentStatus: true,
                                depsReason: true,
                                responsiblePersons: {
                                    orderBy: { createdAt: 'asc' }
                                }
                            },
                            orderBy: { createdAt: 'asc' }
                        }
                    }
                });
            }
        }

        if (!depsHeader) {
            throw AppError.notFound(`DEPS Record not found for '${targetStr}'`);
        }

        // If specific incident requested, find it in incidents list
        const subIncidentId = params.depsIncidentId || params.incidentId || params.depsIncidentNumber;
        if (subIncidentId && Array.isArray(depsHeader.incidents)) {
            const subStr = String(subIncidentId).trim().toLowerCase();
            incident = depsHeader.incidents.find(i =>
                String(i.id).toLowerCase() === subStr ||
                String(i.depsIncidentNumber).toLowerCase() === subStr
            );
        }

        // Otherwise default to first incident
        if (!incident && Array.isArray(depsHeader.incidents) && depsHeader.incidents.length > 0) {
            incident = depsHeader.incidents[0];
        }
    }

    // Fetch sibling incidents list for selection dropdown
    let incidentsList = [];
    if (depsHeader) {
        incidentsList = await tx.OM_DEPS_Incident.findMany({
            where: { depsCaseId: depsHeader.id },
            select: {
                id: true,
                depsIncidentNumber: true,
                depsType: true,
                incidentClaimAmount: true,
                assessedClaimAmount: true,
                recoverySettledAmount: true,
                depsIncidentStatusId: true,
                depsIncidentStatus: {
                    select: { id: true, codeValue: true, description: true }
                },
                investigatorId: true,
                investigatorName: true,
                createdAt: true,
            },
            orderBy: { createdAt: 'asc' }
        });
    }

    const selectedIncidentFormatted = incident ? {
        id: incident.id,
        depsIncidentNumber: incident.depsIncidentNumber,
        depsCaseId: depsHeader?.id || incident.depsCaseId,
        depsCaseNumber: depsHeader?.depsCaseNumber || null,
        cnId: depsHeader?.cnId || null,
        cnNumber: depsHeader?.cn?.gcNumber || null,
        bookingRequestId: depsHeader?.bookingRequestId || null,
        brNumber: depsHeader?.bookingRequest?.bookingNo || null,
        customerId: depsHeader?.customerId || null,
        customerName: depsHeader?.customer?.customerName || depsHeader?.consignorName || null,
        investigatorId: incident.investigatorId || null,
        investigatorName: incident.investigatorName || null,
        investigationFindingId: incident.investigationFindingId || null,
        investigationFinding: incident.investigationFinding || null,
        investigationFindingRemarks: incident.investigationFindingRemarks || null,
        incidentClaimAmount: Number(incident.incidentClaimAmount || 0),
        assessedClaimAmount: incident.assessedClaimAmount !== null && incident.assessedClaimAmount !== undefined ? Number(incident.assessedClaimAmount) : null,
        recoverySettledAmount: incident.recoverySettledAmount !== null && incident.recoverySettledAmount !== undefined ? Number(incident.recoverySettledAmount) : null,
        recoverySettlementModeId: incident.recoverySettlementModeId || null,
        recoverySettlementMode: incident.recoverySettlementMode || null,
        depsIncidentStatusId: incident.depsIncidentStatusId || null,
        depsIncidentStatus: incident.depsIncidentStatus || null,
        depsType: incident.depsType,
        incidentLocation: incident.incidentLocation,
        incidentEvent: incident.incidentEvent,
        incidentDateTime: incident.incidentDateTime,
        incidentReportingDateTime: incident.incidentReportingDateTime,
        reportDate: incident.reportDate,
        incidentDescription: incident.incidentDescription,
        damageType: incident.damageType,
        damageSeverity: incident.damageSeverity,
        damageRemark: incident.damageRemark,
        incidentReportedBy: incident.incidentReportedBy,
        customerRefNo: incident.customerRefNo,
        incidentPkgQty: incident.incidentPkgQty,
        packageNumbers: incident.packageNumbers,
        cnInvoiceQty: incident.cnInvoiceQty,
        cnInvoiceValue: incident.cnInvoiceValue,
        sealStatus: incident.sealStatus,
        insurance: incident.insurance,
        customerEvidence: incident.customerEvidence,
        photosVideos: incident.photosVideos,
        podAttachmentUrl: incident.podAttachmentUrl,
        customerSignatureUrl: incident.customerSignatureUrl,
        driverRemarks: incident.driverRemarks,
        supervisorRemarks: incident.supervisorRemarks,
        gpsLocation: incident.gpsLocation,
        trip: incident.trip || null,
        vehicle: incident.vehicle || null,
        driver: incident.driver ? {
            id: incident.driver.id,
            name: incident.driver.name,
            code: incident.driver.code,
            mobile: incident.driver.mobile,
            driverName: incident.driver.name,
            mobileNo: incident.driver.mobile,
        } : null,
        responsiblePersons: Array.isArray(incident.responsiblePersons) ? incident.responsiblePersons : [],
        createdAt: incident.createdAt,
        updateAt: incident.updateAt,
    } : null;

    const depsHeaderFormatted = depsHeader ? {
        id: depsHeader.id,
        depsCaseNumber: depsHeader.depsCaseNumber,
        cnId: depsHeader.cnId,
        cnNumber: depsHeader.cn?.gcNumber || null,
        bookingRequestId: depsHeader.bookingRequestId || null,
        brNumber: depsHeader.bookingRequest?.bookingNo || null,
        customerId: depsHeader.customerId || null,
        customerName: depsHeader.customer?.customerName || depsHeader.consignorName || null,
        consignorId: depsHeader.consignorId,
        consignorName: depsHeader.consignorName,
        consigneeId: depsHeader.consigneeId,
        consigneeName: depsHeader.consigneeName,
        bookingBranchId: depsHeader.bookingBranchId,
        bookingBranch: depsHeader.bookingBranch || null,
        deliveryBranchId: depsHeader.deliveryBranchId,
        deliveryBranch: depsHeader.deliveryBranch || null,
        depsCaseStatusId: depsHeader.depsCaseStatusId,
        depsCaseStatus: depsHeader.depsCaseStatus || null,
        totalClaimAmount: Number(depsHeader.totalClaimAmount || 0),
        totalSettledAmount: Number(depsHeader.totalSettledAmount || 0),
        totalIncidents: depsHeader.totalIncidents || 0,
        remarks: depsHeader.remarks,
        companyId: depsHeader.companyId,
        clientId: depsHeader.clientId,
        createdAt: depsHeader.createdAt,
        updateAt: depsHeader.updateAt,
    } : null;

    return {
        depsHeader: depsHeaderFormatted,
        incidentsList,
        selectedIncident: selectedIncidentFormatted,
    };
};

/**
 * Saves or updates investigation for a DEPS incident, syncs responsible persons,
 * and updates totalSettledAmount on DEPS Header.
 */
depsService.saveInvestigation = async (db, incidentId, params = {}, user = {}) => {
    const tx = db || prisma;
    const targetIncidentId = incidentId || params.depsIncidentId || params.incidentId || params.id;
    if (!targetIncidentId) {
        throw AppError.badRequest('Incident ID is required to save investigation');
    }

    const clientId = user?.clientId;
    const companyId = user?.companyId;

    const incident = await tx.OM_DEPS_Incident.findFirst({
        where: {
            OR: [
                { id: targetIncidentId },
                { depsIncidentNumber: targetIncidentId }
            ],
            ...(clientId ? { clientId: Number(clientId) } : {}),
            ...(companyId ? { companyId } : {}),
        },
        include: { depsCase: true }
    });

    if (!incident) {
        throw AppError.notFound(`DEPS Incident with ID/Number '${targetIncidentId}' not found`);
    }

    let investigatorName = params.investigatorName;
    if (params.investigatorId && !investigatorName) {
        const u = await tx.MST_ADM_User.findFirst({ where: { id: params.investigatorId }, select: { name: true } });
        if (u) investigatorName = u.name;
    }

    let investigationFindingId = params.investigationFindingId;
    if (investigationFindingId && String(investigationFindingId).trim().length < 25) {
        investigationFindingId = await resolveDepsGeneralCode(tx, {
            clientId: clientId || incident.clientId,
            companyId: companyId || incident.companyId,
            codeType: 'DepsInvestigationFinding',
            preferredValue: investigationFindingId
        });
    }

    let recoverySettlementModeId = params.recoverySettlementModeId;
    if (recoverySettlementModeId && String(recoverySettlementModeId).trim().length < 25) {
        recoverySettlementModeId = await resolveDepsGeneralCode(tx, {
            clientId: clientId || incident.clientId,
            companyId: companyId || incident.companyId,
            codeType: 'DepsSettlementMode',
            preferredValue: recoverySettlementModeId
        });
    }

    await tx.OM_DEPS_Incident.update({
        where: { id: incident.id },
        data: {
            ...(params.investigatorId !== undefined ? { investigatorId: params.investigatorId || null } : {}),
            ...(investigatorName !== undefined ? { investigatorName: investigatorName || null } : {}),
            ...(investigationFindingId !== undefined ? { investigationFindingId: investigationFindingId || null } : {}),
            ...(params.investigationFindingRemarks !== undefined ? { investigationFindingRemarks: params.investigationFindingRemarks || null } : {}),
            ...(params.assessedClaimAmount !== undefined ? { assessedClaimAmount: Number(params.assessedClaimAmount) } : {}),
            ...(params.recoverySettledAmount !== undefined ? { recoverySettledAmount: Number(params.recoverySettledAmount) } : {}),
            ...(recoverySettlementModeId !== undefined ? { recoverySettlementModeId: recoverySettlementModeId || null } : {}),
            ...(params.depsIncidentStatusId ? { depsIncidentStatusId: params.depsIncidentStatusId } : {}),
            ...(params.supervisorRemarks !== undefined ? { supervisorRemarks: params.supervisorRemarks } : {}),
            updateBy: user?.name || 'System',
            updateAt: new Date(),
        }
    });

    // Sync Responsible Persons table
    if (Array.isArray(params.responsiblePersons)) {
        const incomingIds = params.responsiblePersons
            .map(r => r && r.id)
            .filter(id => id && id !== 'null' && id !== 'undefined');

        await tx.OM_DEPS_Incident_Responsible_Person.deleteMany({
            where: {
                depsIncidentId: incident.id,
                ...(incomingIds.length > 0 ? { id: { notIn: incomingIds } } : {})
            }
        });

        for (const rp of params.responsiblePersons) {
            let roleName = rp.roleName;
            if (!roleName && rp.roleId) {
                const r = await tx.MST_GBL_Role.findFirst({ where: { id: rp.roleId }, select: { role: true } });
                roleName = r?.role || null;
            }

            let userName = rp.userName;
            if (!userName && rp.userId) {
                const u = await tx.MST_ADM_User.findFirst({ where: { id: rp.userId }, select: { name: true } });
                userName = u?.name || null;
            }

            const recPercentage = Number(rp.recoveryPercentage || 0);
            let recAmount = Number(rp.recoveryAmount || 0);
            if (!recAmount && recPercentage > 0 && params.recoverySettledAmount) {
                recAmount = (Number(params.recoverySettledAmount) * recPercentage) / 100;
            }

            const personData = {
                roleId: rp.roleId || null,
                roleName: roleName || null,
                userId: rp.userId || null,
                userName: userName || null,
                recoveryPercentage: recPercentage,
                recoveryAmount: recAmount,
                remarks: rp.remarks || null,
                updateBy: user?.name || 'System',
                updateAt: new Date(),
            };

            let existingRow = null;
            if (rp.id && rp.id !== 'null' && rp.id !== 'undefined') {
                existingRow = await tx.OM_DEPS_Incident_Responsible_Person.findFirst({
                    where: { id: rp.id, depsIncidentId: incident.id }
                });
            }

            if (existingRow) {
                await tx.OM_DEPS_Incident_Responsible_Person.update({
                    where: { id: existingRow.id },
                    data: personData
                });
            } else {
                await tx.OM_DEPS_Incident_Responsible_Person.create({
                    data: {
                        depsIncidentId: incident.id,
                        ...personData,
                        companyId: incident.companyId,
                        clientId: incident.clientId,
                        createdBy: user?.name || 'System',
                        createdById: user?.id || 'System',
                        createdByRole: user?.role || 'System',
                    }
                });
            }
        }
    }

    // Recalculate totals on DEPS Header (sum of recovery settled amounts across all incidents)
    const agg = await tx.OM_DEPS_Incident.aggregate({
        where: { depsCaseId: incident.depsCaseId },
        _sum: { recoverySettledAmount: true, incidentClaimAmount: true }
    });

    const totalSettledAmount = Number(agg._sum.recoverySettledAmount || 0);
    const totalClaimAmount = Number(agg._sum.incidentClaimAmount || 0);

    await tx.OM_DEPS_Header.update({
        where: { id: incident.depsCaseId },
        data: {
            totalSettledAmount,
            totalClaimAmount,
            updateBy: user?.name || 'System',
            updateAt: new Date(),
        }
    });

    return await depsService.getInvestigationDetails(tx, { depsIncidentId: incident.id }, user);
};

/**
 * Creates a responsible person row for an incident
 */
depsService.addResponsiblePerson = async (db, params = {}, user = {}) => {
    const tx = db || prisma;
    const { depsIncidentId, roleId, roleName: rawRoleName, userId, userName: rawUserName, recoveryPercentage, recoveryAmount: rawRecAmount, remarks } = params;
    if (!depsIncidentId) {
        throw AppError.badRequest('depsIncidentId is required');
    }

    const incident = await tx.OM_DEPS_Incident.findUnique({
        where: { id: depsIncidentId }
    });
    if (!incident) {
        throw AppError.notFound(`Incident with ID '${depsIncidentId}' not found`);
    }

    let roleName = rawRoleName;
    if (!roleName && roleId) {
        const r = await tx.MST_GBL_Role.findFirst({ where: { id: roleId }, select: { role: true } });
        roleName = r?.role || null;
    }

    let userName = rawUserName;
    if (!userName && userId) {
        const u = await tx.MST_ADM_User.findFirst({ where: { id: userId }, select: { name: true } });
        userName = u?.name || null;
    }

    const recPct = Number(recoveryPercentage || 0);
    let recAmt = Number(rawRecAmount || 0);
    if (!recAmt && recPct > 0 && incident.recoverySettledAmount) {
        recAmt = (Number(incident.recoverySettledAmount) * recPct) / 100;
    }

    return await tx.OM_DEPS_Incident_Responsible_Person.create({
        data: {
            depsIncidentId: incident.id,
            roleId: roleId || null,
            roleName: roleName || null,
            userId: userId || null,
            userName: userName || null,
            recoveryPercentage: recPct,
            recoveryAmount: recAmt,
            remarks: remarks || null,
            companyId: incident.companyId,
            clientId: incident.clientId,
            createdBy: user?.name || 'System',
            createdById: user?.id || 'System',
            createdByRole: user?.role || 'System',
        }
    });
};

/**
 * Updates an existing responsible person row
 */
depsService.updateResponsiblePerson = async (db, id, params = {}, user = {}) => {
    const tx = db || prisma;
    const targetId = id || params.id;
    if (!targetId) throw AppError.badRequest('id is required');

    const existing = await tx.OM_DEPS_Incident_Responsible_Person.findUnique({
        where: { id: targetId }
    });
    if (!existing) {
        throw AppError.notFound(`Responsible person record '${targetId}' not found`);
    }

    let roleName = params.roleName;
    if (!roleName && params.roleId) {
        const r = await tx.MST_GBL_Role.findFirst({ where: { id: params.roleId }, select: { role: true } });
        roleName = r?.role || null;
    }

    let userName = params.userName;
    if (!userName && params.userId) {
        const u = await tx.MST_ADM_User.findFirst({ where: { id: params.userId }, select: { name: true } });
        userName = u?.name || null;
    }

    return await tx.OM_DEPS_Incident_Responsible_Person.update({
        where: { id: targetId },
        data: {
            ...(params.roleId !== undefined ? { roleId: params.roleId || null } : {}),
            ...(roleName !== undefined ? { roleName: roleName || null } : {}),
            ...(params.userId !== undefined ? { userId: params.userId || null } : {}),
            ...(userName !== undefined ? { userName: userName || null } : {}),
            ...(params.recoveryPercentage !== undefined ? { recoveryPercentage: Number(params.recoveryPercentage) } : {}),
            ...(params.recoveryAmount !== undefined ? { recoveryAmount: Number(params.recoveryAmount) } : {}),
            ...(params.remarks !== undefined ? { remarks: params.remarks || null } : {}),
            updateBy: user?.name || 'System',
            updateAt: new Date(),
        }
    });
};

/**
 * Deletes a responsible person row
 */
depsService.deleteResponsiblePerson = async (db, id, user = {}) => {
    const tx = db || prisma;
    const targetId = id;
    if (!targetId) throw AppError.badRequest('id is required');

    const existing = await tx.OM_DEPS_Incident_Responsible_Person.findUnique({
        where: { id: targetId }
    });
    if (!existing) {
        throw AppError.notFound(`Responsible person record '${targetId}' not found`);
    }

    const deleted = await tx.OM_DEPS_Incident_Responsible_Person.delete({
        where: { id: targetId }
    });

    return {
        message: 'Responsible person deleted successfully',
        data: deleted
    };
};

/**
 * Lists responsible persons for an incident
 */
depsService.listResponsiblePersons = async (db, depsIncidentId) => {
    const tx = db || prisma;
    if (!depsIncidentId) throw AppError.badRequest('depsIncidentId is required');

    return await tx.OM_DEPS_Incident_Responsible_Person.findMany({
        where: { depsIncidentId },
        orderBy: { createdAt: 'asc' }
    });
};

/**
 * Fetches Quick Code options for DEPS Incident Investigation
 */
depsService.getInvestigationConfig = async (db, { clientId, companyId } = {}) => {
    const tx = db || prisma;

    let findings = await tx.MST_GBL_GeneralCode.findMany({
        where: {
            codeType: 'DepsInvestigationFinding',
            deleted: false,
            isActive: true,
            ...(clientId ? { clientId: { in: [Number(clientId), 1000] } } : {})
        },
        select: { id: true, codeValue: true, description: true }
    });

    if (findings.length === 0) {
        const defaultFindings = [
            'Packaging Defect',
            'Transit Rough Handling',
            'Loading / Unloading Negligence',
            'Theft / Pilferage',
            'Shortage at Hub',
            'Vehicle Accident',
            'Water / Rain Damage',
            'Human Error',
            'Other'
        ];
        for (const f of defaultFindings) {
            await resolveDepsGeneralCode(tx, {
                clientId,
                companyId,
                codeType: 'DepsInvestigationFinding',
                preferredValue: f
            });
        }
        findings = await tx.MST_GBL_GeneralCode.findMany({
            where: { codeType: 'DepsInvestigationFinding', deleted: false, isActive: true },
            select: { id: true, codeValue: true, description: true }
        });
    }

    let settlementModes = await tx.MST_GBL_GeneralCode.findMany({
        where: {
            codeType: 'DepsSettlementMode',
            deleted: false,
            isActive: true,
            ...(clientId ? { clientId: { in: [Number(clientId), 1000] } } : {})
        },
        select: { id: true, codeValue: true, description: true }
    });

    if (settlementModes.length === 0) {
        const defaultModes = ['Credit Note', 'Insurance', 'Bank Transfer'];
        for (const m of defaultModes) {
            await resolveDepsGeneralCode(tx, {
                clientId,
                companyId,
                codeType: 'DepsSettlementMode',
                preferredValue: m
            });
        }
        settlementModes = await tx.MST_GBL_GeneralCode.findMany({
            where: { codeType: 'DepsSettlementMode', deleted: false, isActive: true },
            select: { id: true, codeValue: true, description: true }
        });
    }

    const statuses = await tx.MST_GBL_GeneralCode.findMany({
        where: {
            codeType: 'DepsIncidentStatus',
            deleted: false,
            isActive: true,
            ...(clientId ? { clientId: { in: [Number(clientId), 1000] } } : {})
        },
        select: { id: true, codeValue: true, description: true }
    });

    return {
        investigationFindings: findings,
        settlementModes,
        incidentStatuses: statuses
    };
};

module.exports = depsService;
