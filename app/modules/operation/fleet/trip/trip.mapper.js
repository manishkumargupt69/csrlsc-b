const { mapAttachmentsWithSignedUrl } = require("../../../../shared/files/signedUrlResolver");

function parseCnList(input) {
    if (!input) return [];
    if (Array.isArray(input)) {
        return input.map((item) => {
            if (typeof item === "string") return item.trim();
            if (item && typeof item === "object") return String(item.gcNumber || item.cnNumber || item.docNumber || "").trim();
            return String(item || "").trim();
        }).filter(Boolean);
    }
    if (typeof input === "string") {
        try {
            const parsed = JSON.parse(input);
            if (Array.isArray(parsed)) return parseCnList(parsed);
        } catch (e) {
            return input.split(",").map((s) => s.trim()).filter(Boolean);
        }
    }
    return [];
}

function mapToCreate(array, mapper) {
    if (!array || array.length === 0) {
        return { create: undefined };
    }

    return {
        create: array.map(mapper),
    };
}

function mapHandlerDetails(details = []) {
    return mapToCreate(details, (detail) => ({
        handlerCount: detail.handlerCount ? Number(detail.handlerCount) : 0,
        roleId: detail.roleId || null,
        location: detail.location || null,
        timeFrom: detail.timeFrom ? new Date(detail.timeFrom) : null,
        timeTo: detail.timeTo ? new Date(detail.timeTo) : null,
        askingPrice: detail.askingPrice ? Number(detail.askingPrice) : 0,
        ...(detail.handlerInfo?.length > 0 && {
            handlerInfo: {
                create: detail.handlerInfo.map((info) => ({
                    employeeName: info.employeeName || "",
                    employeeContact: info.employeeContact || "",
                    empCode: info.empCode || "",
                    vendorEmployeeId: info.vendorEmployeeId || null,
                    employeeId: info.employeeId || null,
                })),
            },
        }),
    }));
}

function mapEquipmentDetails(details = [], allocatedBy) {
    return mapToCreate(details, (detail) => ({
        quantity: detail.quantity ? Number(detail.quantity) : 0,
        location: detail.location || null,
        timeFrom: detail.timeFrom ? new Date(detail.timeFrom) : null,
        timeTo: detail.timeTo ? new Date(detail.timeTo) : null,
        askingPrice: detail.askingPrice ? Number(detail.askingPrice) : 0,
        createdBy: allocatedBy,
        equipmentId: detail.equipmentId || null,
        ...(detail.equipmentInfo?.length > 0 && {
            equipmentInfo: {
                create: detail.equipmentInfo.map((info) => ({
                    operatorName: info.operatorName || "",
                    operatorContact: info.operatorContact || "",
                    equipmentSrNo: info.equipmentSrNo || "",
                })),
            },
        }),
    }));
}

function mapLegBehaviorToArray(value) {
    if (Array.isArray(value)) {
        return value;
    }

    if (value === undefined || value === null || String(value).trim() === "") {
        return [];
    }

    return String(value)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
}

function normalizeLocationText(value) {
    return String(value || "")
        .replace(/\([^)]*\)/g, "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "");
}

function normalizeLegBehavior(value) {
    const normalized = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
    if (["PD", "PICKUPDELIVERY", "PICKUPANDDELIVERY"].includes(normalized)) return "PD";
    return normalized;
}

function formatMergedAddress({ address1, address2, city, state, postalCode }) {
    const parts = [
        address1,
        address2,
        typeof city === "object" ? city?.name : city,
        typeof state === "object" ? state?.name : state,
        typeof postalCode === "object" ? (postalCode?.code || postalCode?.name) : postalCode,
    ]
        .map((item) => (item ? String(item).trim() : ""))
        .filter(Boolean);

    return parts.length ? parts.join(", ") : null;
}

function mapBranchLocation(branch) {
    if (!branch) return null;
    const address1 = branch.branchAddress1 || branch.address1 || null;
    const address2 = branch.branchAddress2 || branch.address2 || null;
    const address = formatMergedAddress({
        address1,
        address2,
        city: branch.city,
        state: branch.state,
        postalCode: branch.postalCode,
    });

    return {
        locationType: "BRANCH",
        id: branch.id,
        nameCode: branch.nameCode,
        branchName: branch.branchName,
        branchCode: branch.branchCode,
        address1,
        address2,
        address,
        latitude: branch.latitude ?? null,
        longitude: branch.longitude ?? null,
    };
}

function mapShipPointLocation(shipPoint) {
    if (!shipPoint) return null;
    const address1 = shipPoint.address1 || null;
    const address2 = shipPoint.address2 || null;
    const address = formatMergedAddress({
        address1,
        address2,
        city: shipPoint.city,
        state: shipPoint.state,
        postalCode: shipPoint.postalCode,
    });

    return {
        locationType: "SHIP_POINT",
        id: shipPoint.id,
        nameCode: shipPoint.nameCode,
        name: shipPoint.name,
        code: shipPoint.code,
        address1,
        address2,
        address,
        latitude: shipPoint.latitude ?? null,
        longitude: shipPoint.longitude ?? null,
    };
}

function locationHasCoordinates(location) {
    return location?.latitude != null && location?.longitude != null;
}

function matchesBranchLocationText(value, branch) {
    const normalizedValue = normalizeLocationText(value);
    if (!normalizedValue || !branch) return false;

    return [branch.nameCode, branch.branchName, branch.branchCode]
        .some((item) => normalizeLocationText(item) === normalizedValue);
}

function matchesShipPointLocationText(value, shipPoint) {
    const normalizedValue = normalizeLocationText(value);
    if (!normalizedValue || !shipPoint) return false;

    return [
        shipPoint.nameCode,
        shipPoint.name,
        shipPoint.code,
        shipPoint.locationName,
        shipPoint.address1,
        shipPoint.address2,
    ].some((item) => normalizeLocationText(item) === normalizedValue);
}

function getJobSourceBranch(job) {
    return (
        job.goodsConsignment?.servingBranch
        || job.goodsConsignment?.bookingBranch
        || job.bookingRequest?.servingBranch
        || job.bookingRequest?.bookingBranch
        || job.branch
        || null
    );
}

function getJobSourceShipPoint(job) {
    return (
        job.goodsConsignment?.consignor
        || job.bookingRequest?.consignor
        || null
    );
}

function getJobDestinationBranch(job) {
    return (
        job.goodsConsignment?.deliveryBranch
        || job.bookingRequest?.deliveryBranch
        || null
    );
}

function getJobDestinationShipPoint(job) {
    return (
        job.goodsConsignment?.consignee
        || job.bookingRequest?.consignee
        || null
    );
}

function resolveJobEndpointLocation(job, endpoint, normalizedJobBehavior) {
    const textValue = endpoint === "source" ? job.from : job.to;
    const branch = endpoint === "source" ? getJobSourceBranch(job) : getJobDestinationBranch(job);
    const shipPoint = endpoint === "source" ? getJobSourceShipPoint(job) : getJobDestinationShipPoint(job);
    const branchLocation = mapBranchLocation(branch);
    const shipPointLocation = mapShipPointLocation(shipPoint);

    if (matchesShipPointLocationText(textValue, shipPoint)) return shipPointLocation;
    if (matchesBranchLocationText(textValue, branch)) return branchLocation;

    if (endpoint === "source" && ["PICKUP", "PD"].includes(normalizedJobBehavior)) {
        return shipPointLocation || branchLocation;
    }

    if (endpoint === "destination" && ["DELIVERY", "PD"].includes(normalizedJobBehavior)) {
        return shipPointLocation || branchLocation;
    }

    if (locationHasCoordinates(branchLocation)) return branchLocation;
    return shipPointLocation || branchLocation;
}

/**
 * Resolves the appropriate Goods Consignment (CN) for a given job.
 */
function resolveJobCn(job, { cnByIdMap, cnsByBookingMap, jobsByBookingMap } = {}) {
    const bookingCns = job.bookingRequestId ? (cnsByBookingMap?.get(job.bookingRequestId) || []) : [];
    const bookingJobsList = job.bookingRequestId ? (jobsByBookingMap?.get(job.bookingRequestId) || []) : [];
    const jobIndexInBooking = bookingJobsList.findIndex((j) => j.id === job.id);

    let resolvedCn = null;
    if (job.gcId) {
        resolvedCn = cnByIdMap?.get(job.gcId) || job.goodsConsignment || null;
    }
    if (!resolvedCn && job.goodsConsignment) {
        resolvedCn = job.goodsConsignment;
    }
    if (!resolvedCn && bookingCns.length > 0) {
        resolvedCn = (jobIndexInBooking >= 0 && bookingCns[jobIndexInBooking])
            ? bookingCns[jobIndexInBooking]
            : bookingCns[0];
    }

    return resolvedCn;
}

/**
 * Resolves job metric totals (weight, volume, packages, distance) and selectedSource
 * based on 2-stage rule: Confirmed CN -> CN data; Unconfirmed -> Max score between Booking & CN.
 */
function resolveJobMetricsAndSource(job, resolvedCn) {
    const cnStatus = String(resolvedCn?.gcStatus?.codeValue || "").trim().toLowerCase();
    const isCnConfirmed = Boolean(resolvedCn) && (cnStatus === "confirmed");

    let selectedSource = null;

    if (isCnConfirmed) {
        selectedSource = resolvedCn;
    } else if (job.bookingRequest && resolvedCn) {
        const bookingScore = (Number(job.bookingRequest.totalWeight) || Number(job.bookingRequest.loadWeight) || 0)
            + (Number(job.bookingRequest.totalVolume) || 0)
            + (Number(job.bookingRequest.totalPackages) || 0)
            + (Number(job.bookingRequest.totalDistance) || 0);

        const cnScore = (Number(resolvedCn.totalWeight) || Number(resolvedCn.loadWeight) || 0)
            + (Number(resolvedCn.totalVolume) || 0)
            + (Number(resolvedCn.totalPackages) || 0)
            + (Number(resolvedCn.totalDistance) || 0);

        selectedSource = cnScore >= bookingScore ? resolvedCn : job.bookingRequest;
    } else {
        selectedSource = resolvedCn || job.bookingRequest || job;
    }

    const totalWeight = selectedSource?.totalWeight ?? selectedSource?.loadWeight ?? job.goodsConsignment?.totalWeight ?? job.goodsConsignment?.loadWeight ?? job.bookingRequest?.totalWeight ?? job.bookingRequest?.loadWeight ?? job.totalWeight ?? 0;
    const totalVolume = selectedSource?.totalVolume ?? job.goodsConsignment?.totalVolume ?? job.bookingRequest?.totalVolume ?? job.totalVolume ?? 0;
    const totalPackages = selectedSource?.totalPackages ?? selectedSource?.totalPackage ?? job.goodsConsignment?.totalPackages ?? job.bookingRequest?.totalPackages ?? job.totalPackages ?? job.totalPackage ?? 0;
    const totalDistance = selectedSource?.totalDistance ?? job.goodsConsignment?.totalDistance ?? job.bookingRequest?.totalDistance ?? job.totalDistance ?? 0;

    return {
        selectedSource,
        totalWeight,
        totalVolume,
        totalPackages,
        totalPackage: totalPackages,
        totalDistance,
    };
}

/**
 * Formats job payload with resolved CN, metric fields, merged locations, consigneeName, etc.
 */
function mapJobResponsePayload(job, options = {}) {
    if (!job || typeof job !== "object" || Array.isArray(job)) {
        return job;
    }

    const { cnByIdMap, cnsByBookingMap, jobsByBookingMap, matchedLeg } = options;

    const normalizedJobBehavior = normalizeLegBehavior(job.legBehavior || job.jobType);
    const resolvedCn = resolveJobCn(job, { cnByIdMap, cnsByBookingMap, jobsByBookingMap });

    const cnId = job.gcId || resolvedCn?.id || job.goodsConsignment?.id || null;
    const cnNumber = resolvedCn?.gcNumber || (job.gcId ? cnByIdMap?.get(job.gcId)?.gcNumber : null) || null;
    const cnType = resolvedCn?.gcType?.codeValue ||
        job.goodsConsignment?.gcType?.codeValue ||
        job.bookingRequest?.gc?.gcType?.codeValue ||
        job.cnType || null;

    const cnTypeId = resolvedCn?.gcTypeId ||
        resolvedCn?.gcType?.id ||
        job.goodsConsignment?.gcTypeId ||
        job.goodsConsignment?.gcType?.id ||
        job.bookingRequest?.gc?.gcTypeId ||
        job.bookingRequest?.gc?.gcType?.id ||
        job.cnTypeId || null;

    const effectiveJobForLocation = { ...job, goodsConsignment: resolvedCn || job.goodsConsignment };
    const sourceLocation = resolveJobEndpointLocation(effectiveJobForLocation, "source", normalizedJobBehavior);
    const destinationLocation = resolveJobEndpointLocation(effectiveJobForLocation, "destination", normalizedJobBehavior);

    const metrics = resolveJobMetricsAndSource(job, resolvedCn);

    return {
        ...job,
        ...(matchedLeg && { matchedLeg }),
        consigneeName: resolvedCn?.consigneeName || job.goodsConsignment?.consigneeName || job.bookingRequest?.consigneeName || null,
        ageingDays: job.ageingDays ?? null,
        ageingDay: job.ageingDays ?? null,
        cnId,
        cnNumber,
        cnType,
        cnTypeId,
        gcType: cnType,
        gcTypeId: cnTypeId,
        goodsConsignment: resolvedCn || job.goodsConsignment || null,
        expectedDeliveryDate: job.expectedDeliveryDate || resolvedCn?.edd || job.goodsConsignment?.edd || job.bookingRequest?.edd || null,
        ...metrics,
        sourceLocation,
        destinationLocation,
        sourceLatitude: sourceLocation?.latitude ?? null,
        sourceLongitude: sourceLocation?.longitude ?? null,
        destinationLatitude: destinationLocation?.latitude ?? null,
        destinationLongitude: destinationLocation?.longitude ?? null,
    };
}

function mapBookingJobLocation(job) {
    return mapJobResponsePayload(job);
}

async function mapTripResponse(trip) {
    if (!trip || typeof trip !== "object" || Array.isArray(trip)) {
        return trip;
    }

    const mappedTrip = { ...trip };

    if (Object.prototype.hasOwnProperty.call(mappedTrip, "legBehavior")) {
        mappedTrip.legBehavior = mapLegBehaviorToArray(mappedTrip.legBehavior);
    }

    if (Array.isArray(mappedTrip.bookingJobs)) {
        mappedTrip.bookingJobs = mappedTrip.bookingJobs.map(mapBookingJobLocation);
    }

    if (Array.isArray(mappedTrip.attachments)) {
        mappedTrip.attachments = await mapAttachmentsWithSignedUrl(mappedTrip.attachments);
    }
    if (Array.isArray(mappedTrip.documents)) {
        mappedTrip.documents = await mapAttachmentsWithSignedUrl(mappedTrip.documents);
    }

    if (Array.isArray(mappedTrip.tripEquipments) && mappedTrip.tripEquipments.length > 0) {
        const prisma = require("../../../../shared/prisma/prisma");
        const allSrNos = new Set();
        mappedTrip.tripEquipments.forEach((eqHeader) => {
            if (Array.isArray(eqHeader.details)) {
                eqHeader.details.forEach((dt) => {
                    if (Array.isArray(dt.equipmentInfo)) {
                        dt.equipmentInfo.forEach((info) => {
                            if (info.equipmentSrNo) allSrNos.add(info.equipmentSrNo);
                        });
                    }
                });
            }
        });

        const ghuMap = new Map();
        if (allSrNos.size > 0) {
            const srNosArray = Array.from(allSrNos);
            const ghuRecords = await prisma.MST_OPS_GHU.findMany({
                where: {
                    OR: [
                        { code: { in: srNosArray } },
                        { id: { in: srNosArray } },
                    ],
                    deleted: false,
                },
                select: {
                    id: true,
                    code: true,
                    description: true,
                    ghuCode: { select: { id: true, itemName: true, itemCode: true } },
                },
            });

            ghuRecords.forEach((ghu) => {
                const name = ghu.ghuCode?.itemName || ghu.description || ghu.code;
                if (ghu.code) ghuMap.set(ghu.code, name);
                if (ghu.id) ghuMap.set(ghu.id, name);
            });
        }

        mappedTrip.tripEquipments.forEach((eqHeader) => {
            if (Array.isArray(eqHeader.details)) {
                eqHeader.details.forEach((dt) => {
                    const fallbackName = dt.equipment?.itemName || dt.equipment?.itemCode || null;
                    if (Array.isArray(dt.equipmentInfo)) {
                        dt.equipmentInfo.forEach((info) => {
                            const name = ghuMap.get(info.equipmentSrNo) || fallbackName || info.equipmentSrNo;
                            info.equipmentName = name;
                            info.ghuName = name;
                        });
                    }
                });
            }
        });
    }

    if (Array.isArray(mappedTrip.routeSegment)) {
        const prisma = require("../../../../shared/prisma/prisma");
        const allCnIdentifiers = new Set();

        mappedTrip.routeSegment.forEach((segment) => {
            const loadList = parseCnList(segment.loadCns);
            const unloadList = parseCnList(segment.unloadCns);
            loadList.forEach((cn) => allCnIdentifiers.add(cn));
            unloadList.forEach((cn) => allCnIdentifiers.add(cn));
        });

        let cnDetailsMap = new Map();
        if (allCnIdentifiers.size > 0) {
            const cns = await prisma.OM_CN_Header.findMany({
                where: {
                    OR: [
                        { id: { in: Array.from(allCnIdentifiers) } },
                        { gcNumber: { in: Array.from(allCnIdentifiers) } },
                    ],
                    ...(mappedTrip.clientId ? { clientId: mappedTrip.clientId } : {}),
                },
                select: {
                    id: true,
                    gcNumber: true,
                    gcDate: true,
                    totalPackages: true,
                    totalWeight: true,
                    loadWeight: true,
                    totalVolume: true,
                    totalDistance: true,
                    customerName: true,
                    consignorName: true,
                    consigneeName: true,
                    rdd: true,
                    edd: true,
                    gcStatus: { select: { id: true, codeValue: true } },
                    gcType: { select: { id: true, codeValue: true } },
                    podStatusId: true,
                    podStatus: { select: { id: true, codeValue: true, description: true } },
                    attachments: true,
                    bookingBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                    servingBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                    deliveryBranch: { select: { id: true, branchName: true, branchCode: true, nameCode: true } },
                    shipmentDetails: {
                        select: {
                            id: true,
                            gcId: true,
                            ghuid: true,
                            ghuName: true,
                            ghuCode: true,
                            ghuDescription: true,
                            ghu: {
                                select: {
                                    id: true,
                                    code: true,
                                    nameCode: true,
                                    description: true,
                                    ghuCode: {
                                        select: {
                                            id: true,
                                            itemName: true,
                                            itemCode: true,
                                            nameCode: true,
                                        }
                                    }
                                }
                            },
                            serials: {
                                select: {
                                    id: true,
                                    serialNo: true,
                                    ghuid: true,
                                    ghu: {
                                        select: {
                                            id: true,
                                            code: true,
                                            nameCode: true,
                                            description: true,
                                            ghuCode: {
                                                select: {
                                                    id: true,
                                                    itemName: true,
                                                    itemCode: true,
                                                    nameCode: true,
                                                }
                                            }
                                        }
                                    }
                                }
                            },
                            labelSerials: {
                                select: {
                                    id: true,
                                    serialNo: true,
                                    ghuid: true,
                                    ghu: {
                                        select: {
                                            id: true,
                                            code: true,
                                            nameCode: true,
                                            description: true,
                                            ghuCode: {
                                                select: {
                                                    id: true,
                                                    itemName: true,
                                                    itemCode: true,
                                                    nameCode: true,
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    hub_CNInv: {
                        select: {
                            docNumber: true,
                            gcId: true,
                            transactions: { select: { packageNumber: true } }
                        }
                    }
                },
            });
            cnDetailsMap = new Map();
            cns.forEach((c) => {
                if (c.id) cnDetailsMap.set(c.id, c);
                if (c.gcNumber) cnDetailsMap.set(c.gcNumber, c);
            });
        }

        const mapCnDetailWithSerials = (identifier) => {
            const found = cnDetailsMap.get(identifier);
            if (!found) {
                return {
                    cnId: identifier && identifier.includes("-") && identifier.length > 20 ? identifier : null,
                    cnNumber: identifier,
                    totalPackages: 0,
                    totalWeight: 0,
                    totalVolume: 0,
                    consignorName: null,
                    consigneeName: null,
                    gcStatus: null,
                    ghuName: null,
                    ghuCode: null,
                    serials: [],
                    serialNumbers: [],
                    ghuDetails: [],
                    serialDetails: [],
                    labelSerials: [],
                    labelSerialNumbers: [],
                    labelSerialDetails: [],
                };
            }

            const goodsSerialObjects = Array.isArray(found.shipmentDetails)
                ? found.shipmentDetails
                    .filter((g) => g.gcId === found.id)
                    .flatMap((g) => {
                        const fallbackGhuName = g.ghu?.ghuCode?.itemName || g.ghuDescription || g.ghuName || g.ghu?.description || g.ghu?.nameCode || null;
                        const fallbackGhuCode = g.ghu?.code || g.ghuCode || null;
                        const fallbackGhuId = g.ghuid || g.ghu?.id || null;

                        if (Array.isArray(g.serials) && g.serials.length > 0) {
                            return g.serials.map((s) => {
                                const ghuName = s.ghu?.ghuCode?.itemName || s.ghu?.description || s.ghu?.nameCode || fallbackGhuName;
                                const ghuCode = s.ghu?.code || fallbackGhuCode;
                                const ghuId = s.ghuid || s.ghu?.id || fallbackGhuId;
                                return {
                                    serialNo: s.serialNo,
                                    serialNumber: s.serialNo,
                                    ghuName: ghuName,
                                    ghuCode: ghuCode,
                                    ghuDescription: s.ghu?.description || g.ghuDescription || null,
                                    ghuNameCode: s.ghu?.nameCode || null,
                                    ghuId: ghuId,
                                };
                            }).filter((obj) => Boolean(obj.serialNo));
                        }
                        return [{
                            serialNo: null,
                            serialNumber: null,
                            ghuName: fallbackGhuName,
                            ghuCode: fallbackGhuCode,
                            ghuDescription: g.ghuDescription || g.ghu?.description || null,
                            ghuNameCode: g.ghu?.nameCode || null,
                            ghuId: fallbackGhuId,
                        }].filter((obj) => Boolean(obj.ghuName));
                    })
                : [];

            const goodsLabelSerialObjects = Array.isArray(found.shipmentDetails)
                ? found.shipmentDetails
                    .filter((g) => g.gcId === found.id)
                    .flatMap((g) => {
                        const fallbackGhuName = g.ghu?.ghuCode?.itemName || g.ghuDescription || g.ghuName || g.ghu?.description || g.ghu?.nameCode || null;
                        const fallbackGhuCode = g.ghu?.code || g.ghuCode || null;
                        const fallbackGhuId = g.ghuid || g.ghu?.id || null;

                        if (Array.isArray(g.labelSerials) && g.labelSerials.length > 0) {
                            return g.labelSerials.map((s) => {
                                const ghuName = s.ghu?.ghuCode?.itemName || s.ghu?.description || s.ghu?.nameCode || fallbackGhuName;
                                const ghuCode = s.ghu?.code || fallbackGhuCode;
                                const ghuId = s.ghuid || s.ghu?.id || fallbackGhuId;
                                return {
                                    serialNo: s.serialNo,
                                    serialNumber: s.serialNo,
                                    ghuName: ghuName,
                                    ghuCode: ghuCode,
                                    ghuDescription: s.ghu?.description || g.ghuDescription || null,
                                    ghuNameCode: s.ghu?.nameCode || null,
                                    ghuId: ghuId,
                                };
                            }).filter((obj) => Boolean(obj.serialNo));
                        }
                        return [];
                    })
                : [];

            const hubSerialObjects = Array.isArray(found.hub_CNInv)
                ? found.hub_CNInv
                    .filter((inv) => inv.gcId === found.id)
                    .flatMap((inv) => (Array.isArray(inv.transactions) ? inv.transactions.map((t) => ({
                        serialNo: t.packageNumber,
                        serialNumber: t.packageNumber,
                        ghuName: null,
                        ghuCode: null,
                        ghuDescription: null,
                        ghuNameCode: null,
                        ghuId: null,
                    })).filter((t) => Boolean(t.serialNo)) : []))
                : [];

            let primaryObjects = [];
            if (goodsSerialObjects.filter((o) => Boolean(o.serialNo)).length > 0) {
                primaryObjects = goodsSerialObjects.filter((o) => Boolean(o.serialNo));
            } else if (hubSerialObjects.length > 0) {
                primaryObjects = hubSerialObjects;
            } else if (goodsSerialObjects.length > 0) {
                primaryObjects = goodsSerialObjects;
            }

            const targetGcNumber = String(found.gcNumber).trim().toUpperCase();
            const uniqueObjectsMap = new Map();

            primaryObjects.forEach((obj) => {
                const s = obj.serialNo;
                if (s) {
                    const str = String(s).trim();
                    if (str.includes("-") || str.includes("/")) {
                        const prefix = str.split(/[-/]/)[0].trim().toUpperCase();
                        if ((prefix.startsWith("CN") || prefix.startsWith("GC")) && prefix !== targetGcNumber) {
                            return;
                        }
                    }
                    if (!uniqueObjectsMap.has(str)) {
                        uniqueObjectsMap.set(str, obj);
                    }
                } else if (!uniqueObjectsMap.has("__NO_SERIAL__")) {
                    uniqueObjectsMap.set("__NO_SERIAL__", obj);
                }
            });

            let finalObjects = Array.from(uniqueObjectsMap.values());
            if (found.totalPackages && finalObjects.length > found.totalPackages) {
                finalObjects = finalObjects.slice(0, found.totalPackages);
            }

            const serialsList = finalObjects.map((o) => o.serialNo).filter(Boolean);
            const ghuDetailsList = finalObjects.map((o) => ({
                serialNo: o.serialNo || null,
                serialNumber: o.serialNo || null,
                ghuName: o.ghuName || null,
                ghuCode: o.ghuCode || null,
                ghuDescription: o.ghuDescription || null,
                ghuNameCode: o.ghuNameCode || null,
                ghuId: o.ghuId || null,
            }));

            const uniqueLabelObjectsMap = new Map();
            goodsLabelSerialObjects.forEach((obj) => {
                const s = obj.serialNo;
                if (s) {
                    const str = String(s).trim();
                    if (!uniqueLabelObjectsMap.has(str)) {
                        uniqueLabelObjectsMap.set(str, obj);
                    }
                }
            });
            const finalLabelObjects = Array.from(uniqueLabelObjectsMap.values());
            const labelSerialsList = finalLabelObjects.map((o) => o.serialNo).filter(Boolean);
            const labelSerialDetailsList = finalLabelObjects.map((o) => ({
                serialNo: o.serialNo || null,
                serialNumber: o.serialNo || null,
                ghuName: o.ghuName || null,
                ghuCode: o.ghuCode || null,
                ghuDescription: o.ghuDescription || null,
                ghuNameCode: o.ghuNameCode || null,
                ghuId: o.ghuId || null,
            }));

            const firstGhuObj = finalObjects.find((o) => o.ghuName) || goodsSerialObjects.find((o) => o.ghuName) || {};

            const mainGhuName = firstGhuObj.ghuName || found.shipmentDetails?.[0]?.ghuName || found.shipmentDetails?.[0]?.ghu?.ghuCode?.itemName || found.shipmentDetails?.[0]?.ghu?.description || null;
            const mainGhuCode = firstGhuObj.ghuCode || found.shipmentDetails?.[0]?.ghuCode || found.shipmentDetails?.[0]?.ghu?.code || null;

            const podStatusValue = found.podStatus?.codeValue || null;
            const podStatusName = found.podStatus?.description || podStatusValue;
            const podStatusObj = found.podStatus ? {
                id: found.podStatus.id,
                codeValue: found.podStatus.codeValue,
                description: found.podStatus.description,
            } : null;

            return {
                cnId: found.id,
                cnNumber: found.gcNumber,
                totalPackages: found.totalPackages || 0,
                totalWeight: found.totalWeight ?? found.loadWeight ?? 0,
                totalVolume: found.totalVolume || 0,
                consignorName: found.consignorName || null,
                consigneeName: found.consigneeName || null,
                gcStatus: found.gcStatus?.codeValue || null,
                podStatusId: found.podStatusId || null,
                podStatus: podStatusValue || podStatusObj,
                podStatusValue: podStatusValue,
                podStatusName: podStatusName,
                podStatusDetails: podStatusObj,
                attachments: found.attachments || [],
                ghuName: mainGhuName,
                ghuCode: mainGhuCode,
                serials: serialsList,
                serialNumbers: serialsList,
                ghuDetails: ghuDetailsList,
                serialDetails: ghuDetailsList,
                labelSerials: labelSerialsList,
                labelSerialNumbers: labelSerialsList,
                labelSerialDetails: labelSerialDetailsList,
            };
        };

        mappedTrip.routeSegment = await Promise.all(
            mappedTrip.routeSegment.map(async (segment) => {
                const mappedSegment = { ...segment };

                const loadCnIdentifiers = parseCnList(segment.loadCns);
                const loadCnsDetails = loadCnIdentifiers.map(mapCnDetailWithSerials);
                mappedSegment.loadCnsDetails = loadCnsDetails;
                mappedSegment.loadCns = loadCnsDetails;
                mappedSegment.totalLoadPackages = loadCnsDetails.reduce((sum, c) => sum + (c.totalPackages || 0), 0);
                mappedSegment.totalLoadWeight = loadCnsDetails.reduce((sum, c) => sum + (c.totalWeight || 0), 0);
                mappedSegment.totalLoadVolume = loadCnsDetails.reduce((sum, c) => sum + (c.totalVolume || 0), 0);

                const unloadCnIdentifiers = parseCnList(segment.unloadCns);
                const unloadCnsDetails = unloadCnIdentifiers.map(mapCnDetailWithSerials);
                mappedSegment.unloadCnsDetails = unloadCnsDetails;
                mappedSegment.unloadCns = unloadCnsDetails;
                mappedSegment.totalUnloadPackages = unloadCnsDetails.reduce((sum, c) => sum + (c.totalPackages || 0), 0);
                mappedSegment.totalUnloadWeight = unloadCnsDetails.reduce((sum, c) => sum + (c.totalWeight || 0), 0);
                mappedSegment.totalUnloadVolume = unloadCnsDetails.reduce((sum, c) => sum + (c.totalVolume || 0), 0);

                const rawEvents = Array.isArray(mappedSegment.operationEvents)
                    ? mappedSegment.operationEvents
                    : Array.isArray(mappedSegment.events)
                    ? mappedSegment.events
                    : [];

                const mappedEvents = await Promise.all(
                    rawEvents.map(async (evt) => {
                        const mappedEvt = { ...evt };
                        if (Array.isArray(mappedEvt.podDocuments)) {
                            mappedEvt.podDocuments = await mapAttachmentsWithSignedUrl(mappedEvt.podDocuments);
                        }
                        return mappedEvt;
                    })
                );

                mappedSegment.operationEvents = mappedEvents;
                mappedSegment.events = mappedEvents;
                return mappedSegment;
            })
        );
    }

    if (Array.isArray(mappedTrip.routeSegmentEvents)) {
        mappedTrip.routeSegmentEvents = await Promise.all(
            mappedTrip.routeSegmentEvents.map(async (evt) => {
                const mappedEvt = { ...evt };
                if (Array.isArray(mappedEvt.podDocuments)) {
                    mappedEvt.podDocuments = await mapAttachmentsWithSignedUrl(mappedEvt.podDocuments);
                }
                return mappedEvt;
            })
        );
    }

    if (Array.isArray(mappedTrip.tripEvents)) {
        mappedTrip.tripEvents = mappedTrip.tripEvents.map((evt) => ({
            id: evt.id,
            tripId: evt.tripId,
            eventId: evt.eventId,
            eventCode: evt.eventCode || evt.event?.eventCode || null,
            eventName: evt.eventName || evt.event?.eventName?.codeValue || evt.event?.nameCode || null,
            eventDate: evt.eventDate,
            remark: evt.remark,
            createdAt: evt.createdAt,
            event: evt.event || null,
        }));
    }

    if (Array.isArray(mappedTrip.tripSubEvents)) {
        mappedTrip.tripSubEvents = mappedTrip.tripSubEvents.map((se) => ({
            id: se.id,
            tripId: se.tripId,
            subEventId: se.sbEventId || se.id,
            sbEventId: se.sbEventId,
            subEventCode: se.subEventCode || se.sbEvent?.subEventCode || null,
            subEventName: se.subEventName || se.sbEvent?.subEventName?.codeValue || se.sbEvent?.nameCode || null,
            eventId: se.sbEvent?.eventId || se.sbEvent?.event?.id || se.eventId || null,
            eventCode: se.sbEvent?.event?.eventCode || null,
            eventName: se.sbEvent?.event?.eventName?.codeValue || se.sbEvent?.event?.nameCode || null,
            eventDate: se.eventDate,
            remark: se.remark,
            createdAt: se.createdAt,
            sbEvent: se.sbEvent || null,
        }));
    }

    if (Array.isArray(mappedTrip.tripEvents)) {
        mappedTrip.tripEvents = mappedTrip.tripEvents.map((evt) => {
            const matchingSubEvents = Array.isArray(mappedTrip.tripSubEvents)
                ? mappedTrip.tripSubEvents.filter((se) => (se.eventId && se.eventId === evt.eventId) || (se.sbEvent && se.sbEvent.eventId === evt.eventId))
                : [];

            return {
                id: evt.id,
                tripId: evt.tripId,
                eventId: evt.eventId,
                eventCode: evt.eventCode || evt.event?.eventCode || null,
                eventName: evt.eventName || evt.event?.eventName?.codeValue || evt.event?.nameCode || null,
                eventDate: evt.eventDate,
                remark: evt.remark,
                createdAt: evt.createdAt,
                subEvents: matchingSubEvents,
                tripSubEvents: matchingSubEvents,
                event: evt.event || null,
            };
        });
    }

    const latestEvent = Array.isArray(mappedTrip.tripEvents) && mappedTrip.tripEvents.length > 0
        ? mappedTrip.tripEvents[0]
        : null;

    const latestSubEvent = Array.isArray(mappedTrip.tripSubEvents) && mappedTrip.tripSubEvents.length > 0
        ? mappedTrip.tripSubEvents[0]
        : null;

    let formattedEventSubEventName = null;
    if (latestEvent?.eventName && latestSubEvent?.subEventName) {
        formattedEventSubEventName = `${latestEvent.eventName} - ${latestSubEvent.subEventName}`;
    } else if (latestEvent?.eventName) {
        formattedEventSubEventName = latestEvent.eventName;
    } else if (latestSubEvent?.subEventName) {
        formattedEventSubEventName = latestSubEvent.subEventName;
    }

    const lastEventObj = latestEvent ? {
        id: latestEvent.id,
        eventId: latestEvent.eventId,
        eventCode: latestEvent.eventCode,
        eventName: latestEvent.eventName,
        eventDate: latestEvent.eventDate,
        remark: latestEvent.remark,
        createdAt: latestEvent.createdAt,
    } : null;

    const lastSubEventObj = latestSubEvent ? {
        id: latestSubEvent.id,
        subEventId: latestSubEvent.subEventId || latestSubEvent.sbEventId,
        sbEventId: latestSubEvent.sbEventId,
        subEventCode: latestSubEvent.subEventCode,
        subEventName: latestSubEvent.subEventName,
        eventId: latestSubEvent.eventId,
        eventCode: latestSubEvent.eventCode,
        eventName: latestSubEvent.eventName,
        eventDate: latestSubEvent.eventDate,
        remark: latestSubEvent.remark,
        createdAt: latestSubEvent.createdAt,
    } : null;

    let lastEventSubEventObj = null;
    if (lastEventObj || lastSubEventObj) {
        lastEventSubEventObj = {
            name: formattedEventSubEventName,
            eventId: lastEventObj?.eventId || lastSubEventObj?.eventId || null,
            eventCode: lastEventObj?.eventCode || lastSubEventObj?.eventCode || null,
            eventName: lastEventObj?.eventName || lastSubEventObj?.eventName || null,
            subEventId: lastSubEventObj?.subEventId || null,
            subEventCode: lastSubEventObj?.subEventCode || null,
            subEventName: lastSubEventObj?.subEventName || null,
            eventDate: (latestSubEvent && latestEvent)
                ? (new Date(latestSubEvent.eventDate) > new Date(latestEvent.eventDate) ? latestSubEvent.eventDate : latestEvent.eventDate)
                : (latestSubEvent?.eventDate || latestEvent?.eventDate || null),
            remark: lastSubEventObj?.remark || lastEventObj?.remark || null,
        };
    }

    mappedTrip.lastEventName = formattedEventSubEventName;
    mappedTrip.lastEventSubEventName = formattedEventSubEventName;
    mappedTrip.lastEvent = formattedEventSubEventName || lastEventObj;
    mappedTrip.lastSubEvent = lastSubEventObj;
    mappedTrip.lastEventSubEvent = formattedEventSubEventName || lastEventSubEventObj;
    mappedTrip.lastEventDetails = lastEventSubEventObj;

    return mappedTrip;
}

async function mapTripResponsePayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return payload;
    }

    const mapped = { ...payload };

    if (mapped.trip) {
        mapped.trip = await mapTripResponse(mapped.trip);
    }

    if (Array.isArray(mapped.data?.data)) {
        mapped.data = {
            ...mapped.data,
            data: await Promise.all(mapped.data.data.map(mapTripResponse)),
        };
    } else if (mapped.data?.data && typeof mapped.data.data === "object") {
        mapped.data = {
            ...mapped.data,
            data: await mapTripResponse(mapped.data.data),
        };
    } else if (mapped.data && typeof mapped.data === "object" && !Array.isArray(mapped.data)) {
        mapped.data = await mapTripResponse(mapped.data);
    }

    return mapped;
}

/**
 * Synchronizes synced metric fields (totalWeight, totalVolume, totalPackages, totalDistance)
 * directly into the DB table `OPS_BR_Job` for fast direct reads.
 */
async function syncBookingJobMetrics(tx, jobIdsInput) {
    const prisma = require("../../../../shared/prisma/prisma");
    const db = tx || prisma;
    const ids = Array.isArray(jobIdsInput) ? jobIdsInput.filter(Boolean) : [jobIdsInput].filter(Boolean);
    if (!ids.length) return [];

    const jobs = await db.OPS_BR_Job.findMany({
        where: { id: { in: ids } },
        select: {
            id: true,
            gcId: true,
            bookingRequestId: true,
            totalWeight: true,
            totalVolume: true,
            totalPackages: true,
            totalDistance: true,
            bookingRequest: {
                select: {
                    id: true,
                    totalWeight: true,
                    loadWeight: true,
                    totalVolume: true,
                    totalPackages: true,
                    totalDistance: true,
                },
            },
            goodsConsignment: {
                select: {
                    id: true,
                    totalWeight: true,
                    loadWeight: true,
                    totalVolume: true,
                    totalPackages: true,
                    totalDistance: true,
                    gcStatus: { select: { codeValue: true } },
                },
            },
        },
    });

    if (!jobs.length) return [];

    const bookingIds = [...new Set(jobs.map((j) => j.bookingRequestId).filter(Boolean))];
    const jobGcIds = [...new Set(jobs.map((j) => j.gcId).filter(Boolean))];

    const linkedCns = (bookingIds.length || jobGcIds.length)
        ? await db.OM_CN_Header.findMany({
            where: {
                OR: [
                    ...(bookingIds.length ? [{ bookingId: { in: bookingIds } }] : []),
                    ...(jobGcIds.length ? [{ id: { in: jobGcIds } }] : []),
                ],
            },
            select: {
                id: true,
                bookingId: true,
                gcNumber: true,
                gcTypeId: true,
                gcType: { select: { id: true, codeValue: true } },
                totalWeight: true,
                loadWeight: true,
                totalVolume: true,
                totalPackages: true,
                totalDistance: true,
                gcStatus: { select: { codeValue: true } },
            },
        })
        : [];

    const cnByIdMap = new Map(linkedCns.map((cn) => [cn.id, cn]));
    const cnsByBookingMap = new Map();
    for (const cn of linkedCns) {
        if (cn.bookingId) {
            if (!cnsByBookingMap.has(cn.bookingId)) {
                cnsByBookingMap.set(cn.bookingId, []);
            }
            cnsByBookingMap.get(cn.bookingId).push(cn);
        }
    }

    const jobsByBookingMap = new Map();
    for (const j of jobs) {
        if (j.bookingRequestId) {
            if (!jobsByBookingMap.has(j.bookingRequestId)) {
                jobsByBookingMap.set(j.bookingRequestId, []);
            }
            jobsByBookingMap.get(j.bookingRequestId).push(j);
        }
    }

    const updates = [];
    for (const job of jobs) {
        const resolvedCn = resolveJobCn(job, { cnByIdMap, cnsByBookingMap, jobsByBookingMap });
        const metrics = resolveJobMetricsAndSource(job, resolvedCn);

        const updated = await db.OPS_BR_Job.update({
            where: { id: job.id },
            data: {
                totalWeight: metrics.totalWeight,
                totalVolume: metrics.totalVolume,
                totalPackages: metrics.totalPackages,
                totalDistance: metrics.totalDistance,
            },
        });
        updates.push(updated);
    }

    return updates;
}

module.exports = {
    mapHandlerDetails,
    mapEquipmentDetails,
    mapTripResponse,
    mapTripResponsePayload,
    formatMergedAddress,
    mapBranchLocation,
    mapShipPointLocation,
    normalizeLocationText,
    normalizeLegBehavior,
    resolveJobEndpointLocation,
    resolveJobCn,
    resolveJobMetricsAndSource,
    mapJobResponsePayload,
    syncBookingJobMetrics,
};
