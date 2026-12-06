const prisma = require("../shared/prisma/prisma");
const commonErrorHandler = require("../shared/errors/commonErrorHandler");
const AppError = require("../shared/errors/AppError");
const bookingRepository = require("../modules/operation/orderManagement/booking/booking.repository");
const commonUtility = require("../shared/helpers/commonUtility");
const commonService = require("../modules/operation/orderManagement/common.service.js");
const gcRepository = require("../modules/operation/orderManagement/gc/gc.repository");
const { autoCreateBookingFromGC } = require("../modules/operation/orderManagement/gc/gc.service");
const tripSheetRepository = require("../modules/operation/fleet/tripSheet/tripSheet.repository");
const commonUtil = require("../shared/helpers/commonUtil");
const { prepareBookingBusinessPayload } = require("../modules/operation/orderManagement/booking/booking.businessValidator");
const bookingService = require("../modules/operation/orderManagement/booking/booking.service");
const vehicleService = require("../modules/masterData/fleet/vehicle/vehicle.service");
const driverService = require("../modules/masterData/fleet/driver/driver.service");
const customerService = require("../modules/masterData/creditControl/customer/customer.service");
const vendorService = require("../modules/masterData/account/vendor/vendor.service");
const gsrnService = require("../modules/operation/procurement/gsrn/gsrn.service");
const internalStockTransferService = require("../modules/operation/procurement/internalStockTransfer/internalStockTransfer.service");

const {
    fetchBookingContractRates,
    mapContractRateForBookingCharge,
} = require("../modules/operation/orderManagement/booking/bookingContractRate.helper");
const {
    resolveGeneralCode,
    resolveState,
    resolveCity,
    resolvePostalCode,
    resolveCountry,
    resolveBranch,
    resolveCustomer,
    resolveShipPoint,
    resolveVehicleType,
    resolveFleetTraffic,
    resolveVendor,
    resolveOem,
    resolveProductModel,
    resolveUser,
    resolveStore,
    resolveItemGroup,
    resolveItemSubGroup,
} = require("./standardApi.resolver");

async function fetchAndApplyContractRatesToBooking(tx, reqBody, subServiceIds) {
    try {
        const { customerId, consignorId, consigneeId, companyId, clientId, brDateTime, vehicleTypeId } = reqBody;

        if (!customerId) {
            return;
        }

        let consignor = null;
        let consignee = null;
        if (consignorId && consigneeId) {
            [consignor, consignee] = await Promise.all([
                tx.MST_OPS_ShipPoint.findUnique({
                    where: { id: consignorId },
                    select: { id: true, name: true, code: true, nameCode: true }
                }),
                tx.MST_OPS_ShipPoint.findUnique({
                    where: { id: consigneeId },
                    select: { id: true, name: true, code: true, nameCode: true }
                }),
            ]);
        }

        const fromGeoName = reqBody.fromGeoName || consignor?.name || consignor?.nameCode || consignor?.code;
        const toGeoName = reqBody.toGeoName || consignee?.name || consignee?.nameCode || consignee?.code;

        if (!fromGeoName || !toGeoName) {
            return;
        }

        let resolvedClientId = clientId;
        if (!resolvedClientId) {
            const customer = await tx.MST_CC_Customer.findUnique({ where: { id: customerId }, select: { clientId: true } });
            resolvedClientId = customer?.clientId;
        }

        const date = brDateTime ? new Date(brDateTime).toISOString().split("T")[0] : new Date().toISOString().split("T")[0];
        const serviceSubServiceIds = subServiceIds
            .map((subServiceId) => ({ serviceId: reqBody.transportServiceTypeId, subServiceId }))
            .filter((s) => s.serviceId && s.subServiceId);

        if (!serviceSubServiceIds.length) {
            return;
        }

        const filters = {
            customerId,
            fromGeoName,
            toGeoName,
            date,
            serviceSubServiceIds,
            vehicleTypeId: vehicleTypeId || reqBody.vehicleTypeId || null,
            weight: reqBody.loadWeight ?? reqBody.weight ?? reqBody.totalWeight ?? null,
            weightUom: "KG",
            volume: reqBody.volume ?? reqBody.totalVolume ?? null,
            volumeUom: reqBody.volumeUom ?? reqBody.totalVolumeUom ?? null,
            distance: reqBody.distance ?? reqBody.totalDistance ?? reqBody.km ?? null,
            distanceUom: reqBody.distanceUom ?? reqBody.totalDistanceUom ?? reqBody.kmUom ?? null,
        };

        const result = await fetchBookingContractRates(filters, resolvedClientId, companyId, tx);
        if (!result) {
            return;
        }

        const charges = [...result.contractRates, ...result.contractNTRates].map(mapContractRateForBookingCharge);
        if (!charges.length) {
            return;
        }

        reqBody.Charge = charges;
        if (result.contract?.id) reqBody.customerContractId = result.contract.id;
        const totalChargeValue = charges.reduce((sum, c) => sum + (c.chargeValue || 0), 0);
        const totalTaxValue = charges.reduce((sum, c) => sum + (c.taxValue || 0), 0);
        reqBody.freightCharge = Number(totalChargeValue.toFixed(2));
        reqBody.taxAmount = Number(totalTaxValue.toFixed(2));
        reqBody.TotalAmount = Number((totalChargeValue + totalTaxValue).toFixed(2));
    } catch (err) {
        console.warn("[StandardAPI][addBooking] Contract rate fetch failed (non-blocking):", err?.message || err);
    }
}

const standardService = {};


standardService.addBooking = async (body, documentsMeta = [], files = []) => {
    try {
        const isArray = Array.isArray(body);
        const bookingRequests = isArray ? body : [body];
        return await prisma.$transaction(async (tx) => {
            const bookings = [];
            for (const reqBody of bookingRequests) {
                const clientWhere = reqBody.clientId ? { clientId: reqBody.clientId } : {};

                // 0. Map gboNo → bookingNo (external reference number from client systems)
                if (reqBody.gboNo && !reqBody.bookingNo) {
                    reqBody.bookingNo = reqBody.gboNo;
                }
                delete reqBody.gboNo;

                // 1. Resolve Customer via Billing Party Code
                const billingPartyLookup = String(reqBody.billingPartyCode || reqBody.billingParty || "").trim();
                if (!billingPartyLookup) {
                    throw AppError.badRequest("Billing Party code is required.");
                }

                const billingParty = await tx.MST_CC_BillingParty.findFirst({
                    where: {
                        code: { equals: billingPartyLookup, mode: "insensitive" },
                        deleted: false,
                        ...clientWhere,
                        ...(reqBody.companyId ? { companyId: reqBody.companyId } : {})
                    },
                    include: {
                        customer: true
                    }
                });

                if (!billingParty) {
                    throw AppError.notFound(`Billing Party '${billingPartyLookup}' not found.`);
                }

                reqBody.billingPartyId = billingParty.id;
                reqBody.customerId = billingParty.customerId;
                reqBody.customerCode = billingParty.customer?.code || billingParty.customerCode;
                reqBody.customerName = billingParty.customer?.name || billingParty.name;


                // 2. Resolve Service & Sub-Service (Dynamic from body, fallback to "Transportation" & ["FTL Transportation"])
                if (!reqBody.transportServiceTypeId) {
                    const rawService = reqBody.transportServiceName || reqBody.serviceName || reqBody.service || reqBody.transportServiceType;
                    reqBody.transportServiceName = (rawService && typeof rawService === "string" && rawService.trim())
                        ? rawService.trim()
                        : "Transportation";
                }

                const rawSubService = reqBody.subServiceNames || reqBody.subServiceName || reqBody.subService || reqBody.transportSubService;
                if (Array.isArray(rawSubService) && rawSubService.length > 0) {
                    reqBody.subServiceNames = rawSubService;
                } else if (typeof rawSubService === "string" && rawSubService.trim()) {
                    reqBody.subServiceNames = [rawSubService.trim()];
                } else if (!reqBody.subServiceId && (!Array.isArray(reqBody.transportSubService) || !reqBody.transportSubService.length)) {
                    reqBody.subServiceNames = ["FTL Transportation"];
                }

                // 3. Normalize Risk Cover ("O" -> "Carrier", "C" -> "Customer", Default: "Customer")
                const rawRiskCover = String(reqBody.riskCover || reqBody.riskCoverName || "").trim();
                if (rawRiskCover.toUpperCase() === "O" || rawRiskCover.toLowerCase() === "carrier") {
                    reqBody.riskCover = "Carrier";
                    reqBody.riskCoverName = "Carrier";
                } else if (rawRiskCover.toUpperCase() === "C" || rawRiskCover.toLowerCase() === "customer") {
                    reqBody.riskCover = "Customer";
                    reqBody.riskCoverName = "Customer";
                } else if (!rawRiskCover && !reqBody.riskCoverId) {
                    reqBody.riskCover = "Customer";
                    reqBody.riskCoverName = "Customer";
                }

                // 4. Normalize Weight (Standard API always uses loadWeightUom = "KG")
                let rawLoadWeight = (reqBody.loadWeight !== undefined && reqBody.loadWeight !== null && reqBody.loadWeight !== "")
                    ? reqBody.loadWeight
                    : (reqBody.weight !== undefined && reqBody.weight !== null && reqBody.weight !== "" ? reqBody.weight : null);

                if (rawLoadWeight !== null) {
                    const parsedWeight = parseFloat(String(rawLoadWeight).trim());
                    reqBody.loadWeight = Number.isFinite(parsedWeight) ? parsedWeight : null;
                } else {
                    reqBody.loadWeight = null;
                }

                reqBody.loadWeightUom = "KG";

                if (reqBody.loadWeight !== null) {
                    reqBody.totalWeight = reqBody.totalWeight !== undefined && reqBody.totalWeight !== null && reqBody.totalWeight !== ""
                        ? (Number.isFinite(parseFloat(reqBody.totalWeight)) ? parseFloat(reqBody.totalWeight) : reqBody.loadWeight)
                        : reqBody.loadWeight;
                }

                const { payload } = await prepareBookingBusinessPayload(
                    reqBody,
                    {
                        clientId: reqBody.clientId,
                        companyId: reqBody.companyId,
                        createdById: reqBody.createdById,
                        branchId: reqBody.branchId,
                        userBranchId: reqBody.branchId,
                    },
                    tx,
                    {
                        source: reqBody.source || "Standard API",
                        throwOnError: true,
                        generateBookingNo: true,
                    }
                );

                const subServiceIds = Array.isArray(payload.transportSubService)
                    ? payload.transportSubService
                    : (payload.subServiceId ? [payload.subServiceId] : []);

                Object.assign(reqBody, payload);

                // Standard API enforce loadWeightUom = "KG"
                reqBody.loadWeightUom = "KG";

                // Override status to "Confirmed" — Standard API bookings are always confirmed on creation
                const confirmedStatus = await bookingRepository.findStatus(tx, "BookingStatus", "Confirmed");
                if (!confirmedStatus) {
                    throw AppError.notFound("Booking status 'Confirmed' not found in master.");
                }
                reqBody.brStatusId = confirmedStatus.id;
                reqBody.submit = true;
                reqBody.confirmAt = new Date();
                reqBody.confirmBy = reqBody.createdBy || null;
                reqBody.confirmById = reqBody.createdById || null;

                delete reqBody.branchId;
                delete reqBody.transportServiceName;
                delete reqBody.serviceName;
                delete reqBody.service;
                delete reqBody.subServiceNames;
                delete reqBody.subServiceName;
                delete reqBody.subService;
                delete reqBody.riskCoverName;
                delete reqBody.bookingBranchName;
                delete reqBody.bookingBranchCode;
                delete reqBody.servingBranchName;
                delete reqBody.servingBranchCode;
                delete reqBody.deliveryBranchName;
                delete reqBody.deliveryBranchCode;
                delete reqBody.serviceNetwork;
                delete reqBody.serviceNetworkName;
                delete reqBody.billingParty;
                delete reqBody.billingPartyCode;
                delete reqBody.transportServiceType;
                delete reqBody.vehicleType;
                delete reqBody.vehicleTypeName;
                delete reqBody.riskCover;
                delete reqBody.bookingBranch;
                delete reqBody.contractId;
                delete reqBody.subServiceId;
                delete reqBody.transportSubService;
                delete reqBody.needPickup;
                delete reqBody.gboNo;
                delete reqBody.weight;
                delete reqBody.weightUom;

                // Fetch and apply contract rates (non-blocking — skips quietly if no match)
                await fetchAndApplyContractRatesToBooking(tx, reqBody, subServiceIds);

                // Prepare nested data & documents
                const nestedData = await commonService.prepareNestedData(reqBody);
                const documentData = documentsMeta?.length && files?.length
                    ? await commonUtility.uploadDocuments(documentsMeta, files, reqBody, "Booking")
                    : null;

                const attachmentsCreate = documentData?.attachments?.create?.length ? documentData : {};

                // Create Booking
                const booking = await bookingRepository.createBooking(tx, {
                    ...reqBody,
                    ...nestedData,
                    ...attachmentsCreate,
                });

                // Attach sub services in relation table OM_BR_Transport_SubService if any
                if (subServiceIds.length > 0) {
                    await tx.OM_BR_Transport_SubService.createMany({
                        data: subServiceIds.map((subId) => ({
                            bookingRequestId: booking.id,
                            subServiceId: subId,
                        })),
                        skipDuplicates: true,
                    });
                }

                if (typeof bookingService.copyJobMasterDataToBookingJobs === "function") {
                    await bookingService.copyJobMasterDataToBookingJobs(tx, booking.id);
                }

                // Order Tracking
                await commonUtility.orderTracking({
                    bookingId: booking.id,
                    bookingNo: booking.bookingNo,
                    status: "Confirmed",
                    source: booking.servingBranchId,
                    destination: booking.deliveryBranchId,
                    currentLocation: booking.bookingBranchId || booking.servingBranchId,
                    createdBy: booking.createdBy,
                    createdById: booking.createdById,
                    createdByRole: booking.createdByRole,
                    clientId: booking.clientId,
                    companyId: booking.companyId,
                    tx,
                });

                bookings.push(booking);
            }

            return {
                message: "Booking created successfully",
                data: isArray ? bookings : bookings[0],
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "BookingRequest", "addBooking");
    }
};

standardService.addGC = async (body, documentsMeta = [], files = []) => {
    try {
        return await prisma.$transaction(async (tx) => {

            const [
                customer,
                consignor,
                consignee,
                transportService,
                riskCover,
                gcType,
                bookingBranch,
                servingBranch,
                deliveryBranch,
            ] = await Promise.all([
                resolveCustomer(tx, body.customerCode || body.customerName, { clientId: body.clientId }, body.companyId),
                resolveShipPoint(tx, body.consignorCode || body.consignorName, { clientId: body.clientId }, body.companyId),
                resolveShipPoint(tx, body.consigneeCode || body.consigneeName, { clientId: body.clientId }, body.companyId),
                body.transportServiceName
                    ? tx.MST_OPS_Service.findFirst({
                        where: {
                            clientId: body.clientId,
                            companyId: body.companyId,
                            deleted: false,
                            serviceName: { is: { codeValue: body.transportServiceName } },
                        },
                    })
                    : null,
                body.riskCoverName
                    ? resolveGeneralCode(tx, "RiskCover", body.riskCoverName)
                    : null,
                resolveGeneralCode(tx, "GCType", body.gcTypeName),
                body.bookingBranchName
                    ? resolveBranch(tx, body.bookingBranchName, body.clientId, body.companyId)
                    : null,
                body.servingBranchName
                    ? resolveBranch(tx, body.servingBranchName, body.clientId, body.companyId)
                    : null,
                body.deliveryBranchName
                    ? resolveBranch(tx, body.deliveryBranchName, body.clientId, body.companyId)
                    : null,
            ]);

            if (!customer) throw AppError.notFound(`Customer '${body.customerCode || body.customerName}' not found.`);
            if (!consignor) throw AppError.notFound(`Consignor '${body.consignorCode || body.consignorName}' not found.`);
            if (!consignee) throw AppError.notFound(`Consignee '${body.consigneeCode || body.consigneeName}' not found.`);
            if (body.transportServiceName && !transportService) throw AppError.notFound(`Transport service '${body.transportServiceName}' not found.`);
            if (body.riskCoverName && !riskCover) throw AppError.notFound(`Risk cover '${body.riskCoverName}' not found.`);
            if (!gcType) throw AppError.notFound(`GC type '${body.gcTypeName}' not found.`);
            if (!bookingBranch) throw AppError.notFound(`Booking branch '${body.bookingBranchName}' not found.`);
            if (!servingBranch) throw AppError.notFound(`Serving branch '${body.servingBranchName}' not found.`);
            if (!deliveryBranch) throw AppError.notFound(`Delivery branch '${body.deliveryBranchName}' not found.`);

            let transportServiceTypeId = null;
            if (transportService) {
                transportServiceTypeId = transportService.id;

                // Resolve Sub Services (optional)
                if (body.subServiceNames && body.subServiceNames.length > 0) {
                    const subServices = await tx.MST_OPS_Sub_Service.findMany({
                        where: {
                            name: { in: body.subServiceNames },
                            serviceMasterId: transportService.id,
                            clientId: body.clientId,
                            companyId: body.companyId,
                            deleted: false,
                        },
                        select: { id: true, name: true },
                    });

                    const notFound = body.subServiceNames.filter((n) => !subServices.map((s) => s.name).includes(n));
                    if (notFound.length > 0) throw AppError.notFound(`Sub services not found: ${notFound.join(", ")}`);

                    body.transportSubService = subServices.map((s) => s.id);
                }
            }

            const riskCoverId = riskCover ? riskCover.id : null;

            //  Generate GC Number
            const prefixType = await gcRepository.findStatus(tx, "DocumentType", "CN");
            if (!prefixType) throw AppError.notFound("Prefix type for CN not found");

            body.gcNumber = await commonUtility.generatePrefixNumber({
                typeId: prefixType.id,
                branchId: bookingBranch.id,
                clientId: body.clientId,
                companyId: body.companyId,
                tx,
            });

            //  Resolve GC Status
            if (body.submit) {
                const status = await gcRepository.findStatus(tx, "CNStatus", "Submitted");
                if (!status) throw AppError.notFound("GC status 'SUBMITTED' not found");
                body.gcStatusId = status.id;
            } else {
                const status = await gcRepository.findStatus(tx, "CNStatus", "Draft");
                if (!status) throw AppError.notFound("GC status 'DRAFT' not found");
                body.gcStatusId = status.id;
            }

            //  Inject resolved IDs
            body.customerId = customer.id;
            body.customerName = customer.name;
            body.customerCode = customer.code;
            body.consignorId = consignor.id;
            body.consignorName = consignor.name;
            body.consignorCode = consignor.code;
            body.consignorMobile = consignor.contactPhone;
            body.consignorEmail = consignor.contactEmail;
            body.consignorAddress = consignor.address1;
            body.consigneeId = consignee.id;
            body.consigneeName = consignee.name;
            body.consigneeCode = consignee.code;
            body.consigneeMobile = consignee.contactPhone;
            body.consigneeEmail = consignee.contactEmail;
            body.consigneeAddress = consignee.address1;
            body.transportServiceTypeId = transportServiceTypeId;
            body.riskCoverId = riskCoverId;
            body.gcTypeId = gcType.id;
            body.bookingBranchId = bookingBranch.id;
            body.servingBranchId = servingBranch.id;
            body.deliveryBranchId = deliveryBranch.id;
            if (body.source) {
                body.source = String(body.source).trim().toUpperCase();
            }

            //  Delete raw input fields
            delete body.transportServiceName;
            delete body.subServiceNames;
            delete body.riskCoverName;
            delete body.gcTypeName;
            delete body.bookingBranchName;
            delete body.servingBranchName;
            delete body.deliveryBranchName;

            //  Auto create booking if bookingId not provided
            if (!body.bookingId) {
                const booking = await autoCreateBookingFromGC(tx, body);
                body.bookingId = booking.id;
            }

            //  Prepare nested data & documents
            const nestedData = await commonService.prepareNestedData(body);
            const documentData = await commonUtility.uploadDocuments(documentsMeta, files, body, "CN");

            if (documentData) {
                body.attachments = documentData.attachments;
            }

            //  Create GC
            const gc = await gcRepository.createGc(tx, {
                ...body,
                ...nestedData,
                ...documentData,
            });

            //  CN Tracking
            await commonUtility.CNTracking({
                cnNumber: body.gcNumber,
                status: "Draft",
                fromBranchId: body.servingBranchId,
                toBranchId: body.deliveryBranchId,
                createdBy: body.createdBy,
                createdById: body.createdById,
                createdByRole: body.createdByRole,
                gcId: gc.id,
                bookingId: gc.bookingId,
                clientId: body.clientId,
                companyId: body.companyId,
                syncPackageTracking: true,
                tx,
            });

            return { message: "GC created successfully", data: gc };
        });

    } catch (err) {
        throw commonErrorHandler(err, "OM_CN_Header", "addGC");
    }
};

standardService.allocateTrip = async (body) => {
    try {
        return await prisma.$transaction(async (tx) => {
            const {
                vehicleTypeName,
                jobNames = [],
                source,
                via = [],
                destination,
                transportMode,
                ownershipType,
                loadStatus,
                vehicleNumber,
                driverMobile,
                legBehavior = [],
                startDate,
                endDate,
                routeName,
                routeKm,
                clientId,
                companyId,
                createdBy,
                createdById,
                createdByRole,
                branchId,
            } = body;

            // ─── Validations ───────────────────────────────────────────────
            const normalizedLoadStatus = String(loadStatus).trim().toUpperCase();
            if (!["EMPTY", "LOADED"].includes(normalizedLoadStatus)) {
                throw AppError.badRequest("loadStatus must be EMPTY or LOADED.");
            }

            const normalizedVia = Array.isArray(via) ? via : [];
            const normalizedLegBehavior = Array.isArray(legBehavior) ? legBehavior : [];
            const normalizedJobNames = Array.isArray(jobNames) ? jobNames.filter(Boolean) : [];
            const isLoaded = normalizedLoadStatus === "LOADED";

            if (isLoaded && !normalizedJobNames.length) {
                throw AppError.badRequest("jobNames is required when loadStatus is LOADED.");
            }

            if (isLoaded && normalizedLegBehavior.length === 0) {
                throw AppError.badRequest("legBehavior is required when loadStatus is LOADED.");
            }

            // ─── Parallel Master & Job Lookups (Phase 2) ──────────────────────────
            const [vehicleType, route, jobs, submittedStatus] = await Promise.all([
                resolveVehicleType(tx, vehicleTypeName, { clientId }),
                tx.MST_OPS_Route.findFirst({
                    where: { name: routeName, clientId, companyId, deleted: false }
                }),
                normalizedJobNames.length
                    ? tx.OPS_BR_Job.findMany({
                        where: { clientId, companyId, jobName: { in: normalizedJobNames } },
                        select: {
                            id: true,
                            jobName: true,
                            transitTime: true,
                            totalWeight: true,
                            totalVolume: true,
                        }
                    })
                    : [],
                resolveGeneralCode(tx, "TripStatus", "Submitted"),
            ]);

            if (!vehicleType) throw AppError.notFound(`Vehicle type '${vehicleTypeName}' not found.`);
            if (!route) throw AppError.notFound(`Route '${routeName}' not found.`);
            if (normalizedJobNames.length) {
                const notFoundJobs = normalizedJobNames.filter(
                    name => !jobs.map(j => j.jobName).includes(name)
                );
                if (notFoundJobs.length) {
                    throw AppError.notFound(`Jobs not found: ${notFoundJobs.join(", ")}`);
                }
            }
            if (!submittedStatus) throw AppError.notFound("Trip status 'Submitted' not found.");

            // ─── Calculate Dates & Totals ──────────────────────────────────
            const totalTransitHours = jobs.reduce((sum, j) => sum + (j.transitTime || 0), 0);
            const totalWeight = jobs.reduce((sum, j) => sum + (j.totalWeight || 0), 0);
            const totalVolume = jobs.reduce((sum, j) => sum + (j.totalVolume || 0), 0);

            const tripStartDate = new Date(startDate);
            let tripEndDate = null;

            if (isLoaded) {
                tripEndDate = new Date(tripStartDate);
                tripEndDate.setHours(tripEndDate.getHours() + totalTransitHours);
            } else if (endDate) {
                tripEndDate = new Date(endDate);
            }

            // ─── Resolve Vehicle & Driver (vehicleNumber + driverMobile) 
            let resolvedVehicleId = null;
            let resolvedDriverId = null;
            let resolvedVehicle = null;
            let resolvedDriver = null;

            const isOwn = String(ownershipType || "").trim().toLowerCase() === "own";

            if (isOwn) {
                if (!vehicleNumber || !driverMobile) {
                    throw AppError.badRequest(
                        "vehicleNumber and driverMobile are required when ownershipType is 'Own'."
                    );
                }

                // Resolve Vehicle & Driver concurrently (Phase 2)
                [resolvedVehicle, resolvedDriver] = await Promise.all([
                    tx.MST_FLT_Vehicle.findFirst({
                        where: { vehicleNumber, clientId, companyId, deleted: false }
                    }),
                    tx.MST_FLT_Driver.findFirst({
                        where: { mobile: driverMobile, clientId, companyId, deleted: false }
                    }),
                ]);

                if (!resolvedVehicle) {
                    throw AppError.notFound(`Vehicle '${vehicleNumber}' not found.`);
                }
                resolvedVehicleId = resolvedVehicle.id;

                if (!resolvedDriver) {
                    throw AppError.notFound(`Driver with mobile '${driverMobile}' not found.`);
                }
                resolvedDriverId = resolvedDriver.id;
            }

            // ─── Trip Number ───────────────────────────────────────────────
            const tripNumber = await commonUtil.autoGenerateCode(
                "OPS_PE_TRIP_HEADER",
                "Trip",
                "tripNumber",
                clientId,
                companyId
            );

            // ─── Create Trip ───────────────────────────────────────────────
            const trip = await tx.OPS_PE_TRIP_HEADER.create({
                data: {
                    tripNumber,
                    source,
                    via: isLoaded ? normalizedVia.join(",") : null,
                    destination,
                    mode: transportMode || "Road",
                    legBehavior: isLoaded ? normalizedLegBehavior.join(",") : null,
                    vehicleTypeId: vehicleType.id,
                    startDate: tripStartDate,
                    endDate: tripEndDate,
                    statusId: submittedStatus.id,
                    ownershipType: ownershipType || null,
                    vehicleId: resolvedVehicleId,
                    driverId: resolvedDriverId,
                    clientId,
                    createdBy,
                    createdById,
                    createdByRole,
                    companyId,
                    totalWeight,
                    totalVolume,
                    loadStatus: normalizedLoadStatus,
                    routeName: route.name,
                    routeId: route.id,
                    routeKm,
                }
            });

            // ─── TripSheet Logic (only when ownershipType === "Own") ───────
            let tripSheet = null;
            let isNewTripSheet = false;

            if (isOwn) {
                // Step 1: Check if an active TripSheet already exists for this vehicle
                const existingTripSheet = await tx.FLT_TripSheet_Header.findFirst({
                    where: {
                        vehicleId: resolvedVehicleId,
                        clientId,
                        companyId,
                        fromDate: { lte: tripEndDate ?? tripStartDate },
                        OR: [
                            { toDate: null },
                            { toDate: { gte: tripStartDate } },
                        ],
                    }
                });

                if (existingTripSheet) {
                    // ── Existing TripSheet found → just link the trip ──────
                    tripSheet = existingTripSheet;
                    isNewTripSheet = false;

                    await tripSheetRepository.updateTripLinks(tx, [trip.id], existingTripSheet.id);

                } else {
                    // Before creating a new TripSheet — check for driver conflict
                    const driverConflict = await tx.FLT_TripSheet_Header.findFirst({
                        where: {
                            driverId: resolvedDriverId,
                            clientId,
                            companyId,
                            fromDate: { lte: tripEndDate ?? tripStartDate },
                            OR: [
                                { toDate: null },
                                { toDate: { gte: tripStartDate } },
                            ],
                        }
                    });

                    if (driverConflict) {
                        throw AppError.unprocessable(
                            `Driver already assigned to TripSheet '${driverConflict.tripSheetNumber}' in this time range.`
                        );
                    }

                    // ── Not found → create a new TripSheet ──────────────────

                    const prefixType = await tripSheetRepository.findPrefixType(tx);
                    if (!prefixType) throw AppError.notFound("Prefix type for TripSheet not found.");

                    const createdStatus = await tripSheetRepository.findCreatedStatus(tx);
                    if (!createdStatus) throw AppError.notFound("TripSheet status 'Created' not found.");

                    const tripSheetNumber = await commonUtility.generatePrefixNumber({
                        typeId: prefixType.id,
                        branchId,
                        clientId,
                        companyId,
                        tx,
                    });

                    tripSheet = await tripSheetRepository.createTripSheet(tx, {
                        vehicleId: resolvedVehicleId,
                        driverId: resolvedDriverId,
                        fromDate: tripStartDate,
                        toDate: tripEndDate,
                        statusId: createdStatus.id,
                        branchId,
                        tripSheetNumber,
                        companyId,
                        clientId,
                        createdBy,
                        createdByRole,
                        createdById,
                    });

                    isNewTripSheet = true;

                    await tripSheetRepository.updateTripLinks(tx, [trip.id], tripSheet.id);
                }
            }

            return {
                message: "Trip allocated successfully",
                trip,
                tripSheet,
                isNewTripSheet,
                assignedJobs: jobs.length,
            };
        });

    } catch (err) {
        throw commonErrorHandler(err, "Trip", "allocateTrip");
    }
};

standardService.addShipPoint = async (body) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;

        const clientWhere = clientId === 1000
            ? { clientId }
            : { clientId: { in: [clientId, 1000] } };

        const manualCode = body.code || body.shipPointCode;
        if (!manualCode || !String(manualCode).trim()) {
            throw AppError.badRequest("code is required.");
        }
        const code = String(manualCode).trim();
        const autoCodeGenerated = false;

        const rawType = String(body.type || body.typeName || "Consignor-Consignee").trim();
        const isAllowedType = ["consignor-consignee", "consignor consignee", "customer", "dealer", "own"].includes(rawType.toLowerCase());
        if (!isAllowedType) {
            throw AppError.badRequest("Only 'Consignor-Consignee' type is supported in Standard API.");
        }

        const stateName = String(body.state || body.stateName || "").trim();
        if (!stateName) {
            throw AppError.badRequest("state is required.");
        }

        const cityName = String(body.city || body.cityName || "").trim();
        if (!cityName) {
            throw AppError.badRequest("city is required.");
        }

        const postalCodeVal = String(body.postalCode || body.pincode || "").trim();
        if (!postalCodeVal) {
            throw AppError.badRequest("postalCode is required.");
        }

        // Determine consigneeType & dealerName
        let consigneeType = null;
        let dealerName = null;

        const rawConsigneeType = String(body.consigneeType || "").trim().toUpperCase();
        if (rawConsigneeType === "DEALER") {
            consigneeType = "DEALER";
        } else if (rawConsigneeType === "OWN" || rawConsigneeType === "CUSTOMER") {
            consigneeType = "OWN";
        } else if (body.dealerName || body.dealer || rawType.toUpperCase() === "DEALER") {
            consigneeType = "DEALER";
        } else {
            consigneeType = "OWN";
        }

        if (consigneeType === "DEALER") {
            dealerName = body.dealerName ? String(body.dealerName).trim() : (body.dealer ? String(body.dealer).trim() : null);
        }

        const customerLookup = String(body.customer || body.customerCode || body.customerName || "").trim();
        if (!customerLookup) {
            throw AppError.badRequest("Customer is required when Type is Consignor-Consignee.");
        }

        return await prisma.$transaction(async (tx) => {
            // 1. Resolve independent master & geo records in parallel (Phase 2)
            const branchLookup = (body.branchId ? null : (body.branchName || body.branch)) || null;

            const [typeRecord, stateRecord, postalCodeRecord, customerRecord, branch] = await Promise.all([
                resolveGeneralCode(tx, "ShipPointType", "Consignor-Consignee", "ShipPoint type 'Consignor-Consignee' not found in General Code."),
                resolveState(tx, stateName, `State '${stateName}' not found.`),
                resolvePostalCode(tx, postalCodeVal, `Postal code '${postalCodeVal}' not found.`),
                resolveCustomer(tx, customerLookup, clientWhere, companyId, `Customer '${customerLookup}' not found.`),
                branchLookup ? resolveBranch(tx, branchLookup, clientId, companyId) : null,
            ]);

            const typeId = typeRecord.id;
            const stateId = stateRecord.id;
            const postalCodeId = postalCodeRecord.id;
            const customerId = customerRecord.id;
            const customerName = customerRecord.name;
            const branchId = body.branchId || (branch ? branch.id : null);

            // 2. Resolve City by Name (depends on stateId)
            const cityRecord = await resolveCity(tx, cityName, stateId, `City '${cityName}' not found.`);
            const cityId = cityRecord.id;

            // 7. Determine ShipPoint Name
            let name = body.name ? String(body.name).trim() : null;
            if (!name) {
                const basePart = consigneeType === "DEALER" ? (dealerName || "DEALER") : "OWN";
                const nameParts = [basePart, customerName, cityRecord.name, postalCodeRecord.code].filter(Boolean);
                name = nameParts.join(" - ");
            }

            if (!name) {
                throw AppError.badRequest("ShipPoint name could not be determined. Please provide 'name' or required fields.");
            }

            // 8. Check if ShipPoint with same code already exists
            const existingCode = await tx.MST_OPS_ShipPoint.findFirst({
                where: {
                    code,
                    ...clientWhere,
                    companyId,
                    deleted: false
                }
            });

            // Check Duplicate Name (excluding the existing record if updating)
            const existingName = await tx.MST_OPS_ShipPoint.findFirst({
                where: {
                    name,
                    ...clientWhere,
                    companyId,
                    deleted: false,
                    ...(existingCode ? { NOT: { id: existingCode.id } } : {})
                }
            });

            if (existingName) {
                throw AppError.badRequest(`ShipPoint with name '${name}' already exists.`);
            }

            const nameCode = `${name} (${code})`;

            // Normalize Geofencing
            let geofencingStatus = null;
            const rawGeo = String(body.geofencingStatus || body.Geofencing || "").trim().toUpperCase();
            if (["YES", "NO", "NOT_REQUIRED"].includes(rawGeo)) {
                geofencingStatus = rawGeo;
            }

            // Optional contact info (save empty string if omitted to satisfy Prisma String schema)
            const contactPerson = String(body.contactPerson || body.contactName || body.nameOfContact || "").trim();
            const contactPhone = String(body.contactPhone || body.phone || body.mobile || "").trim();
            const contactEmail = String(body.contactEmail || body.email || "").trim();

            if (existingCode) {
                // UPDATE existing ShipPoint
                const updated = await tx.MST_OPS_ShipPoint.update({
                    where: { id: existingCode.id },
                    data: {
                        name,
                        nameCode,
                        additionalName: body.additionalName !== undefined ? body.additionalName : existingCode.additionalName,
                        locationName: body.locationName !== undefined ? body.locationName : existingCode.locationName,
                        consigneeType,
                        dealerName,
                        customerId,
                        customerName,
                        address1: body.address1 !== undefined ? body.address1 : existingCode.address1,
                        address2: body.address2 !== undefined ? body.address2 : existingCode.address2,
                        contactPerson,
                        contactPhone,
                        contactEmail,
                        latitude: body.latitude ? parseFloat(body.latitude) : existingCode.latitude,
                        longitude: body.longitude ? parseFloat(body.longitude) : existingCode.longitude,
                        Geofencing: geofencingStatus || existingCode.Geofencing,
                        geofenceType: body.geofenceType !== undefined ? body.geofenceType : existingCode.geofenceType,
                        geofenceShape: body.geofenceShape !== undefined ? body.geofenceShape : existingCode.geofenceShape,
                        geofencePolygon: body.geofencePolygon !== undefined ? body.geofencePolygon : existingCode.geofencePolygon,
                        googleLocation: body.googleLocation !== undefined ? body.googleLocation : existingCode.googleLocation,
                        branchId: branchId || existingCode.branchId,
                        cityId,
                        stateId,
                        postalCodeId,
                        typeId,
                        updateBy: body.createdBy || body.updateBy,
                        updateAt: new Date(),
                    },
                });

                return {
                    message: "ShipPoint updated successfully",
                    data: updated
                };
            }

            // 9. Create ShipPoint
            const created = await tx.MST_OPS_ShipPoint.create({
                data: {
                    name,
                    code,
                    nameCode,
                    autoCodeGenerated: false,
                    additionalName: body.additionalName || null,
                    locationName: body.locationName || null,
                    consigneeType,
                    dealerName,
                    customerId,
                    customerName,
                    address1: body.address1 || null,
                    address2: body.address2 || null,
                    contactPerson,
                    contactPhone,
                    contactEmail,
                    latitude: body.latitude ? parseFloat(body.latitude) : null,
                    longitude: body.longitude ? parseFloat(body.longitude) : null,
                    Geofencing: geofencingStatus,
                    geofenceType: body.geofenceType || null,
                    geofenceShape: body.geofenceShape || null,
                    geofencePolygon: body.geofencePolygon || null,
                    googleLocation: body.googleLocation || null,
                    branchId,
                    cityId,
                    stateId,
                    postalCodeId,
                    typeId,
                    clientId,
                    companyId,
                    createdBy: body.createdBy,
                    createdById: body.createdById,
                    createdByRole: body.createdByRole,
                },
            });

            return {
                message: "ShipPoint added successfully",
                data: created
            };
        });

    } catch (err) {
        throw commonErrorHandler(err, "ShipPoint", "addShipPoint");
    }
};

standardService.addVehicle = async (body, documentsMeta = [], files = []) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Validate & Normalize Vehicle Number
        const vehicleNumber = String(body.vehicleNumber || "").trim().toUpperCase();
        if (!vehicleNumber) {
            throw AppError.badRequest("Vehicle Number is required.");
        }
        body.vehicleNumber = vehicleNumber;

        // 2. Validate & Normalize Ownership Type
        const rawOwnership = String(body.ownershipType || "").trim().toLowerCase();
        const validOwnershipTypes = {
            own: "Own",
            market: "Market",
            dedicated: "Dedicated",
            associate: "Associate",
            contracted: "Contracted",
        };
        const ownershipType = validOwnershipTypes[rawOwnership];
        if (!ownershipType) {
            throw AppError.badRequest(
                `Invalid ownershipType '${body.ownershipType}'. Must be one of: Own, Market, Dedicated, Associate, Contracted.`
            );
        }
        body.ownershipType = ownershipType;

        // 3. Extract lookup values
        const vehicleTypeLookup = String(body.vehicleType || body.vehicleTypeName || "").trim();
        if (!vehicleTypeLookup) {
            throw AppError.badRequest("Vehicle Type is required.");
        }

        const fleetTrafficLookup = String(body.fleetTraffic || body.fleetTrafficName || "").trim();
        if (!fleetTrafficLookup) {
            throw AppError.badRequest("Fleet Traffic is required.");
        }

        const controllingLocLookup = String(
            body.controllingLocation || body.controllingLocationName || body.fleetHub || ""
        ).trim();
        const makeLookup = String(body.make || body.manufacturer || body.oem || "").trim();
        const segmentLookup = String(body.segment || body.vehicleSegment || "").trim();
        const emissionLookup = String(body.emissionStandard || "").trim();
        const dealerTypeLookup = String(body.dealerType || "").trim();
        const vendorLookup = String(body.vendor || body.vendorName || body.vendorCode || "").trim();
        const dealerLookup = String(body.dealerName || body.dealerVendor || "").trim();
        const statusLookup = String(body.vehicleStatus || "").trim();

        // 4. Concurrently resolve independent lookups via Promise.all
        const [
            vehicleTypeRecord,
            fleetTrafficRecord,
            branchRecord,
            oemRecord,
            segmentRecord,
            emissionRecord,
            dealerTypeRecord,
            vendorRecord,
            dealerRecord,
            statusRecord,
        ] = await Promise.all([
            resolveVehicleType(prisma, vehicleTypeLookup, clientWhere, companyId, `Vehicle type '${vehicleTypeLookup}' not found.`),
            resolveFleetTraffic(prisma, fleetTrafficLookup, clientWhere, companyId, `Fleet traffic '${fleetTrafficLookup}' not found.`),
            controllingLocLookup ? resolveBranch(prisma, controllingLocLookup, clientId, companyId, `Controlling location / Branch '${controllingLocLookup}' not found.`) : Promise.resolve(null),
            makeLookup ? resolveOem(prisma, makeLookup, clientWhere, companyId, `Make / Manufacturer '${makeLookup}' not found.`) : Promise.resolve(null),
            segmentLookup ? resolveGeneralCode(prisma, "VehicleSegment", segmentLookup, `Vehicle segment '${segmentLookup}' not found.`) : Promise.resolve(null),
            emissionLookup ? resolveGeneralCode(prisma, "EmissionStandard", emissionLookup, `Emission standard '${emissionLookup}' not found.`) : Promise.resolve(null),
            dealerTypeLookup ? resolveGeneralCode(prisma, "DealerType", dealerTypeLookup, `Dealer type '${dealerTypeLookup}' not found.`) : Promise.resolve(null),
            vendorLookup ? resolveVendor(prisma, vendorLookup, clientWhere, companyId, `Vendor '${vendorLookup}' not found.`) : Promise.resolve(null),
            dealerLookup ? resolveVendor(prisma, dealerLookup, clientWhere, companyId, `Dealer vendor '${dealerLookup}' not found.`) : Promise.resolve(null),
            statusLookup ? resolveGeneralCode(prisma, "VehicleStatus", statusLookup, `Vehicle status '${statusLookup}' not found.`) : Promise.resolve(null),
        ]);

        body.vehicleTypeId = vehicleTypeRecord.id;
        body.fleetTrafficId = fleetTrafficRecord.id;

        if (branchRecord) {
            body.controllingLocationId = branchRecord.id;
        } else if (fleetTrafficRecord.branchId) {
            body.controllingLocationId = fleetTrafficRecord.branchId;
        }

        if (oemRecord) {
            body.makeId = oemRecord.id;
        }

        // 5. Resolve Product Model (dependent on makeId if found, or provides makeId fallback)
        const modelLookup = String(body.model || body.modelNo || body.modelName || "").trim();
        if (modelLookup) {
            const modelRecord = await resolveProductModel(
                prisma,
                modelLookup,
                body.makeId,
                clientWhere,
                companyId,
                `Model '${modelLookup}' not found.`
            );
            body.modelId = modelRecord.id;
            if (!body.makeId && modelRecord.makeId) {
                body.makeId = modelRecord.makeId;
            }
        }

        if (segmentRecord) body.segmentId = segmentRecord.id;
        if (emissionRecord) body.emissionStandardId = emissionRecord.id;
        if (dealerTypeRecord) body.dealerTypeId = dealerTypeRecord.id;
        if (vendorRecord) body.vendorId = vendorRecord.id;
        if (dealerRecord) body.dealerNameId = dealerRecord.id;
        if (statusRecord) body.vehicleStatusId = statusRecord.id;


        // 14. Owner Name default
        if (!body.ownerName) {
            body.ownerName = body.ownershipType === "Own"
                ? (body.ownerName || "Own")
                : (vendorRecord?.name || body.vehicleNumber);
        }

        // 15. Normalize Booleans
        if (body.hypothecated !== undefined) {
            body.hypothecated = body.hypothecated === true ||
                String(body.hypothecated).toLowerCase() === "true" ||
                String(body.hypothecated).toLowerCase() === "yes" ||
                String(body.hypothecated) === "1";
        }
        if (body.isAC !== undefined) {
            body.isAC = body.isAC === true ||
                String(body.isAC).toLowerCase() === "true" ||
                String(body.isAC).toLowerCase() === "yes" ||
                String(body.isAC) === "1";
        }

        // 16. Normalize Numbers
        if (body.initialKm !== undefined && body.initialKm !== null && body.initialKm !== "") {
            body.initialKm = parseFloat(body.initialKm) || 0;
        }
        if (body.capacityRcTon !== undefined && body.capacityRcTon !== null && body.capacityRcTon !== "") {
            body.capacityRcTon = parseFloat(body.capacityRcTon);
        }
        if (body.tareWeightTon !== undefined && body.tareWeightTon !== null && body.tareWeightTon !== "") {
            body.tareWeightTon = parseFloat(body.tareWeightTon);
        }
        if (body.goodsWeightAllowedTon !== undefined && body.goodsWeightAllowedTon !== null && body.goodsWeightAllowedTon !== "") {
            body.goodsWeightAllowedTon = parseFloat(body.goodsWeightAllowedTon);
        }
        if (body.grossWeightAllowedTon !== undefined && body.grossWeightAllowedTon !== null && body.grossWeightAllowedTon !== "") {
            body.grossWeightAllowedTon = parseFloat(body.grossWeightAllowedTon);
        }
        if (body.dimensions !== undefined && body.dimensions !== null && body.dimensions !== "") {
            body.dimensions = parseFloat(body.dimensions);
        }
        if (body.totalTyres !== undefined && body.totalTyres !== null && body.totalTyres !== "") {
            body.totalTyres = parseInt(body.totalTyres, 10);
        }
        if (body.noOfTyresWithoutStepney !== undefined && body.noOfTyresWithoutStepney !== null && body.noOfTyresWithoutStepney !== "") {
            body.noOfTyresWithoutStepney = parseInt(body.noOfTyresWithoutStepney, 10);
        }
        if (body.noOfStepney !== undefined && body.noOfStepney !== null && body.noOfStepney !== "") {
            body.noOfStepney = parseInt(body.noOfStepney, 10);
        }
        if (body.yearOfManufacturing !== undefined && body.yearOfManufacturing !== null && body.yearOfManufacturing !== "") {
            body.yearOfManufacturing = parseInt(body.yearOfManufacturing, 10);
        }

        // 17. Normalize Dates
        if (body.registrationDate) body.registrationDate = new Date(body.registrationDate);
        if (body.initialKmDate) body.initialKmDate = new Date(body.initialKmDate);
        if (body.purchaseDate) body.purchaseDate = new Date(body.purchaseDate);
        if (body.amcUpto) body.amcUpto = new Date(body.amcUpto);

        // 18. Resolve Preferred Customers if passed
        if (Array.isArray(body.preferredCustomers) && body.preferredCustomers.length > 0) {
            const prefCustList = [];
            for (const pc of body.preferredCustomers) {
                const custLookup = typeof pc === "string" ? pc : (pc?.customer || pc?.customerCode || pc?.customerName || pc?.customerId);
                if (custLookup) {
                    const custRecord = await prisma.MST_CC_Customer.findFirst({
                        where: {
                            OR: [
                                { id: custLookup },
                                { code: { equals: custLookup, mode: "insensitive" } },
                                { name: { equals: custLookup, mode: "insensitive" } },
                                { nameCode: { equals: custLookup, mode: "insensitive" } },
                            ],
                            deleted: false,
                            ...clientWhere,
                            ...(companyId ? { companyId } : {}),
                        },
                        select: { id: true }
                    });
                    if (custRecord) {
                        prefCustList.push({ customerId: custRecord.id });
                    }
                }
            }
            body.preferredCustomers = prefCustList;
        }

        // 19. Resolve GPS Devices if passed
        if (Array.isArray(body.gpsDevices) && body.gpsDevices.length > 0) {
            const gpsList = [];
            for (const dev of body.gpsDevices) {
                let deviceTypeId = dev.deviceTypeId || null;
                if (!deviceTypeId && dev.deviceType) {
                    const dtRec = await prisma.MST_GBL_GeneralCode.findFirst({
                        where: {
                            codeType: { in: ["DeviceType", "GPSDeviceType"] },
                            codeValue: { equals: dev.deviceType, mode: "insensitive" },
                            deleted: false,
                        },
                        select: { id: true },
                    });
                    if (dtRec) deviceTypeId = dtRec.id;
                }

                let vendorId = dev.vendorId || null;
                const devVendorLookup = dev.vendor || dev.vendorName || dev.vendorCode || dev.gpsVendorCode || dev.gpsVendorName;
                if (!vendorId && devVendorLookup) {
                    const venRec = await prisma.MST_ACT_Vendor.findFirst({
                        where: {
                            OR: [
                                { code: { equals: devVendorLookup, mode: "insensitive" } },
                                { name: { equals: devVendorLookup, mode: "insensitive" } },
                            ],
                            deleted: false,
                            ...clientWhere,
                            ...(companyId ? { companyId } : {}),
                        },
                        select: { id: true },
                    });
                    if (venRec) vendorId = venRec.id;
                }

                gpsList.push({
                    deviceTypeId,
                    vendorId,
                    imeiNumber: dev.imeiNumber,
                });
            }
            body.gpsDevices = gpsList;
        }

        // 20. Clean up human-readable lookup string fields so Prisma doesn't treat them as invalid relation arguments
        delete body.vehicleType;
        delete body.vehicleTypeName;
        delete body.fleetTraffic;
        delete body.fleetTrafficName;
        delete body.controllingLocation;
        delete body.controllingLocationName;
        delete body.fleetHub;
        delete body.make;
        delete body.manufacturer;
        delete body.oem;
        delete body.model;
        delete body.modelNo;
        delete body.modelName;
        delete body.segment;
        delete body.vehicleSegment;
        delete body.emissionStandard;
        delete body.dealerType;
        delete body.vendor;
        delete body.vendorName;
        delete body.vendorCode;
        delete body.dealerName;
        delete body.dealerVendor;
        delete body.vehicleStatus;

        // 21. Delegate to vehicleService.addVehicle for full transactional business flow
        return await vehicleService.addVehicle(body, documentsMeta, files);

    } catch (err) {
        throw commonErrorHandler(err, "Vehicle", "addVehicle");
    }
};

standardService.addDriver = async (body, documentsMeta = [], files = []) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Validate & Normalize Driver Name
        const name = String(body.name || "").trim();
        if (!name) {
            throw AppError.badRequest("Driver Name is required.");
        }
        body.name = name;

        // 2. Validate & Normalize License Number
        const licenseNumber = String(body.licenseNumber || "").trim().toUpperCase();
        if (!licenseNumber) {
            throw AppError.badRequest("License Number is required.");
        }
        body.licenseNumber = licenseNumber;

        // 3. Validate & Normalize Mobile
        const mobile = body.mobile ? String(body.mobile).trim() : null;
        if (!mobile) {
            throw AppError.badRequest("Mobile number is required.");
        }
        body.mobile = mobile;

        // 4. Normalize Email
        if (body.email) {
            body.email = String(body.email).trim().toLowerCase();
        }

        // 5. Check Duplicates (licenseNumber, mobile, email, passportNumber)
        const duplicateConditions = [
            { licenseNumber: { equals: body.licenseNumber, mode: "insensitive" } },
            { mobile: body.mobile },
        ];
        if (body.email) {
            duplicateConditions.push({ email: { equals: body.email, mode: "insensitive" } });
        }
        if (body.passportNumber) {
            duplicateConditions.push({ passportNumber: { equals: String(body.passportNumber).trim(), mode: "insensitive" } });
        }

        const existingDriver = await prisma.MST_FLT_Driver.findFirst({
            where: {
                ...clientWhere,
                ...(companyId ? { companyId } : {}),
                OR: duplicateConditions,
            },
            select: {
                licenseNumber: true,
                mobile: true,
                email: true,
                passportNumber: true,
            },
        });

        if (existingDriver) {
            if (existingDriver.licenseNumber?.toUpperCase() === body.licenseNumber.toUpperCase()) {
                throw AppError.badRequest(`License Number '${body.licenseNumber}' already exists.`);
            }
            if (existingDriver.mobile === body.mobile) {
                throw AppError.badRequest(`Mobile '${body.mobile}' already exists.`);
            }
            if (body.email && existingDriver.email?.toLowerCase() === body.email.toLowerCase()) {
                throw AppError.badRequest(`Email '${body.email}' already exists.`);
            }
            if (body.passportNumber && existingDriver.passportNumber?.toUpperCase() === String(body.passportNumber).trim().toUpperCase()) {
                throw AppError.badRequest(`Passport Number '${body.passportNumber}' already exists.`);
            }
        }

        // 6. Extract lookup strings
        const licenseTypeLookup = String(body.licenseType || body.licenseTypeName || "").trim();
        const employmentTypeLookup = String(body.employmentType || body.employmentTypeName || "").trim();
        const statusLookup = String(body.status || body.statusName || body.driverStatus || "").trim();
        const vehicleLookup = String(body.assignedVehicleNumber || body.assignedVehicle || body.vehicleNumber || "").trim();
        const permCountryLookup = String(body.permCountry || body.permCountryName || body.permCountryCode || "").trim();
        const permStateLookup = String(body.permState || body.permStateName || body.permStateCode || "").trim();
        const permCityLookup = String(body.permCity || body.permCityName || "").trim();
        const permPincodeLookup = String(body.permPincode || body.permPostalCode || "").trim();
        const tempCountryLookup = String(body.tempCountry || body.tempCountryName || body.tempCountryCode || "").trim();
        const tempStateLookup = String(body.tempState || body.tempStateName || body.tempStateCode || "").trim();
        const tempCityLookup = String(body.tempCity || body.tempCityName || "").trim();
        const tempPincodeLookup = String(body.tempPincode || body.tempPostalCode || "").trim();
        const branchLookup = String(body.branch || body.branchName || body.branchCode || "").trim();

        // 7. Parallel Master & Address Lookups (Phase 2)
        const [
            licenseTypeRecord,
            employmentTypeRecord,
            statusRecord,
            vehicleRecord,
            permCountry,
            permState,
            permPincode,
            tempCountry,
            tempState,
            tempPincode,
            branchRecord,
        ] = await Promise.all([
            licenseTypeLookup ? resolveGeneralCode(prisma, null, licenseTypeLookup) : null,
            employmentTypeLookup ? resolveGeneralCode(prisma, null, employmentTypeLookup) : null,
            statusLookup ? resolveGeneralCode(prisma, "DriverStatus", statusLookup) : null,
            vehicleLookup ? prisma.MST_FLT_Vehicle.findFirst({
                where: {
                    vehicleNumber: { equals: vehicleLookup, mode: "insensitive" },
                    ...clientWhere,
                    ...(companyId ? { companyId } : {}),
                },
            }) : null,
            permCountryLookup ? resolveCountry(prisma, permCountryLookup) : null,
            permStateLookup ? resolveState(prisma, permStateLookup) : null,
            permPincodeLookup ? resolvePostalCode(prisma, permPincodeLookup) : null,
            tempCountryLookup ? resolveCountry(prisma, tempCountryLookup) : null,
            tempStateLookup ? resolveState(prisma, tempStateLookup) : null,
            tempPincodeLookup ? resolvePostalCode(prisma, tempPincodeLookup) : null,
            branchLookup ? resolveBranch(prisma, branchLookup, clientId, companyId) : null,
        ]);

        if (licenseTypeLookup && !licenseTypeRecord) throw AppError.notFound(`License Type '${licenseTypeLookup}' not found.`);
        if (employmentTypeLookup && !employmentTypeRecord) throw AppError.notFound(`Employment Type '${employmentTypeLookup}' not found.`);
        if (statusLookup && !statusRecord) throw AppError.notFound(`Driver status '${statusLookup}' not found.`);
        if (vehicleLookup && !vehicleRecord) throw AppError.notFound(`Vehicle '${vehicleLookup}' not found.`);
        if (permCountryLookup && !permCountry) throw AppError.notFound(`Permanent Country '${permCountryLookup}' not found.`);
        if (permStateLookup && !permState) throw AppError.notFound(`Permanent State '${permStateLookup}' not found.`);
        if (permPincodeLookup && !permPincode) throw AppError.notFound(`Permanent Postal Code '${permPincodeLookup}' not found.`);
        if (tempCountryLookup && !tempCountry) throw AppError.notFound(`Temporary Country '${tempCountryLookup}' not found.`);
        if (tempStateLookup && !tempState) throw AppError.notFound(`Temporary State '${tempStateLookup}' not found.`);
        if (tempPincodeLookup && !tempPincode) throw AppError.notFound(`Temporary Postal Code '${tempPincodeLookup}' not found.`);
        if (branchLookup && !branchRecord) throw AppError.notFound(`Branch '${branchLookup}' not found.`);

        if (licenseTypeRecord) body.licenseTypeId = licenseTypeRecord.id;
        if (employmentTypeRecord) body.employmentTypeId = employmentTypeRecord.id;
        if (statusRecord) body.statusId = statusRecord.id;
        if (vehicleRecord) {
            body.assignedVehicleId = vehicleRecord.id;
            body.assignedVehicleNumber = vehicleRecord.vehicleNumber;
        }
        if (permCountry) body.permCountryId = permCountry.id;
        if (permState) body.permStateId = permState.id;
        if (permPincode) body.permPincodeId = permPincode.id;
        if (tempCountry) body.tempCountryId = tempCountry.id;
        if (tempState) body.tempStateId = tempState.id;
        if (tempPincode) body.tempPincodeId = tempPincode.id;
        if (branchRecord) body.branchId = branchRecord.id;

        // 8. Resolve Cities (depends on respective stateId)
        if (permCityLookup) {
            const city = await resolveCity(prisma, permCityLookup, body.permStateId, `Permanent City '${permCityLookup}' not found.`);
            body.permCityId = city.id;
            if (!body.permStateId && city.stateId) body.permStateId = city.stateId;
        }
        if (tempCityLookup) {
            const city = await resolveCity(prisma, tempCityLookup, body.tempStateId, `Temporary City '${tempCityLookup}' not found.`);
            body.tempCityId = city.id;
            if (!body.tempStateId && city.stateId) body.tempStateId = city.stateId;
        }

        // 9. Normalize Marital Status (Single, Married, Divorced, Widowed)
        const rawMaritalStatus = String(body.maritalStatus || body.maritalStatusId || "").trim().toLowerCase();
        if (rawMaritalStatus) {
            const maritalStatusMap = {
                single: "Single",
                married: "Married",
                divorced: "Divorced",
                widowed: "Widowed",
            };
            const mappedStatus = maritalStatusMap[rawMaritalStatus];
            if (!mappedStatus) {
                throw AppError.badRequest(`Invalid maritalStatus '${body.maritalStatus || body.maritalStatusId}'. Must be one of: Single, Married, Divorced, Widowed.`);
            }
            body.maritalStatusId = mappedStatus;
        }

        // 14. Normalize Dates
        if (body.dateOfBirth) body.dateOfBirth = new Date(body.dateOfBirth);
        if (body.dateOfJoining) body.dateOfJoining = new Date(body.dateOfJoining);
        if (body.licenseIssueDate) body.licenseIssueDate = new Date(body.licenseIssueDate);
        if (body.licenseValidTill) body.licenseValidTill = new Date(body.licenseValidTill);
        if (body.lastStatusDate) body.lastStatusDate = new Date(body.lastStatusDate);
        if (body.lastWorkingDay) body.lastWorkingDay = new Date(body.lastWorkingDay);
        if (body.guarantorApprovedAt) body.guarantorApprovedAt = new Date(body.guarantorApprovedAt);
        if (body.guarantorRejectedAt) body.guarantorRejectedAt = new Date(body.guarantorRejectedAt);

        // 15. Normalize Numbers & Booleans
        if (body.openingBalance !== undefined && body.openingBalance !== null && body.openingBalance !== "") {
            body.openingBalance = parseFloat(body.openingBalance);
        }
        if (body.licenseVerified !== undefined) {
            body.licenseVerified = Boolean(body.licenseVerified);
        }
        if (body.faceRegistered !== undefined) {
            body.faceRegistered = Boolean(body.faceRegistered);
        }
        if (body.autoCodeGenerated !== undefined) {
            body.autoCodeGenerated = Boolean(body.autoCodeGenerated);
        }

        // 16. Delete Transient Lookup Fields
        delete body.licenseType;
        delete body.licenseTypeName;
        delete body.employmentType;
        delete body.employmentTypeName;
        delete body.status;
        delete body.statusName;
        delete body.driverStatus;
        delete body.assignedVehicle;
        delete body.maritalStatus;
        delete body.permCountry;
        delete body.permCountryName;
        delete body.permCountryCode;
        delete body.permState;
        delete body.permStateName;
        delete body.permStateCode;
        delete body.permCity;
        delete body.permCityName;
        delete body.permPincode;
        delete body.permPostalCode;
        delete body.tempCountry;
        delete body.tempCountryName;
        delete body.tempCountryCode;
        delete body.tempState;
        delete body.tempStateName;
        delete body.tempStateCode;
        delete body.tempCity;
        delete body.tempCityName;
        delete body.tempPincode;
        delete body.tempPostalCode;
        delete body.branch;
        delete body.branchName;
        delete body.branchCode;

        // 17. Delegate to driverService.addDriver for transactional creation & ledger generation
        return await driverService.addDriver(body, documentsMeta, files);

    } catch (err) {
        throw commonErrorHandler(err, "Driver", "addDriver");
    }
};

standardService.addCustomer = async (body) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Validate & Normalize Customer Name
        const name = String(body.name || "").trim();
        if (!name) {
            throw AppError.badRequest("Customer Name is required.");
        }
        body.name = name;

        // 2. Validate Address1
        const address1 = String(body.address1 || "").trim();
        if (!address1) {
            throw AppError.badRequest("Address1 is required.");
        }
        body.address1 = address1;

        // 3. Normalize Basic Fields
        if (body.email) body.email = String(body.email).trim().toLowerCase();
        if (body.mobile) body.mobile = String(body.mobile).trim();
        if (body.website) body.website = String(body.website).trim();
        if (body.panNo) body.panNo = String(body.panNo).trim().toUpperCase();
        if (body.tanNo) body.tanNo = String(body.tanNo).trim().toUpperCase();
        if (body.cin || body.CIN) {
            body.cin = String(body.cin || body.CIN).trim().toUpperCase();
            body.CIN = body.cin;
        }

        // 4. Extract lookup strings
        const companyTypeLookup = String(body.companyType || body.companyTypeName || "").trim();
        const categoryLookup = String(body.category || body.categoryName || body.payCategory || "").trim();
        const customerGroupLookup = String(body.customerGroup || body.customerGroupName || body.customerGroupCode || "").trim();
        const lobLookup = String(body.LOB || body.lob || body.LOBName || body.lobName || "").trim();
        const salesPersonLookup = String(body.salesPerson || body.salesPersonName || body.salesPersonCode || "").trim();
        const accountManagerLookup = String(body.accountManager || body.accountManagerName || body.accountManagerCode || "").trim();
        const countryLookup = String(body.country || body.countryName || body.countryCode || "").trim();
        const stateLookup = String(body.state || body.stateName || body.stateCode || "").trim();
        const cityLookup = String(body.city || body.cityName || "").trim();
        const postalCodeLookup = String(body.postalCode || body.pincode || "").trim();

        // 5. Parallel Duplicate Check & Master Lookups (Phase 2)
        const [
            existingCustomer,
            companyTypeRecord,
            categoryRecord,
            groupRecord,
            lobRecord,
            salesPersonRecord,
            accountManagerRecord,
            countryRecord,
            stateRecord,
            pincodeRecord,
        ] = await Promise.all([
            prisma.MST_CC_Customer.findFirst({
                where: {
                    name: { equals: name, mode: "insensitive" },
                    ...clientWhere,
                    ...(companyId ? { companyId } : {}),
                    deleted: false,
                },
                select: { id: true, name: true, code: true },
            }),
            companyTypeLookup
                ? resolveGeneralCode(prisma, null, companyTypeLookup)
                : null,
            categoryLookup
                ? prisma.MST_GBL_GeneralCode.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { codeType: "CustPayCategory", codeValue: { equals: categoryLookup, mode: "insensitive" } },
                            { codeValue: { equals: categoryLookup, mode: "insensitive" } },
                        ],
                    },
                })
                : null,
            customerGroupLookup
                ? prisma.MST_CC_Customer_Group.findFirst({
                    where: {
                        deleted: false,
                        customerGroup: { equals: customerGroupLookup, mode: "insensitive" },
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                })
                : null,
            lobLookup
                ? prisma.MST_GBL_GeneralCode.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { codeType: "CustomerLOB", codeValue: { equals: lobLookup, mode: "insensitive" } },
                            { codeValue: { equals: lobLookup, mode: "insensitive" } },
                        ],
                    },
                })
                : null,
            salesPersonLookup
                ? resolveUser(prisma, salesPersonLookup, clientWhere)
                : null,
            accountManagerLookup
                ? resolveUser(prisma, accountManagerLookup, clientWhere)
                : null,
            countryLookup
                ? resolveCountry(prisma, countryLookup)
                : null,
            stateLookup
                ? resolveState(prisma, stateLookup)
                : null,
            postalCodeLookup
                ? resolvePostalCode(prisma, postalCodeLookup)
                : null,
        ]);

        if (existingCustomer) throw AppError.badRequest(`Customer '${name}' already exists.`);
        if (companyTypeLookup && !companyTypeRecord) throw AppError.notFound(`Company Type '${companyTypeLookup}' not found.`);
        if (categoryLookup && !categoryRecord) throw AppError.notFound(`Pay Category '${categoryLookup}' not found.`);
        if (customerGroupLookup && !groupRecord) throw AppError.notFound(`Customer Group '${customerGroupLookup}' not found.`);
        if (lobLookup && !lobRecord) throw AppError.notFound(`LOB '${lobLookup}' not found.`);
        if (salesPersonLookup && !salesPersonRecord) throw AppError.notFound(`Sales Person '${salesPersonLookup}' not found.`);
        if (accountManagerLookup && !accountManagerRecord) throw AppError.notFound(`Account Manager '${accountManagerLookup}' not found.`);
        if (countryLookup && !countryRecord) throw AppError.notFound(`Country '${countryLookup}' not found.`);
        if (stateLookup && !stateRecord) throw AppError.notFound(`State '${stateLookup}' not found.`);
        if (postalCodeLookup && !pincodeRecord) throw AppError.notFound(`Postal Code '${postalCodeLookup}' not found.`);

        if (companyTypeRecord) body.companyTypeId = companyTypeRecord.id;
        if (categoryRecord) body.categoryId = categoryRecord.id;
        if (groupRecord) body.customerGroupId = groupRecord.id;
        if (lobRecord) body.LOBId = lobRecord.id;
        if (salesPersonRecord) body.salesPersonId = salesPersonRecord.id;
        if (accountManagerRecord) body.accountManagerId = accountManagerRecord.id;
        if (countryRecord) body.countryId = countryRecord.id;
        if (stateRecord) body.stateId = stateRecord.id;
        if (pincodeRecord) body.postalCodeId = pincodeRecord.id;

        // 6. Resolve City (depends on stateId if available)
        if (cityLookup) {
            const city = await resolveCity(prisma, cityLookup, body.stateId, `City '${cityLookup}' not found.`);
            body.cityId = city.id;
            if (!body.stateId && city.stateId) body.stateId = city.stateId;
        }

        // 12. Normalize Numbers & Booleans
        if (body.creditLimit !== undefined && body.creditLimit !== null && body.creditLimit !== "") {
            body.creditLimit = parseFloat(body.creditLimit);
        }
        if (body.clientVendorRating !== undefined && body.clientVendorRating !== null && body.clientVendorRating !== "") {
            body.clientVendorRating = parseInt(body.clientVendorRating, 10);
        }
        if (body.grRequired !== undefined) body.grRequired = Boolean(body.grRequired);
        if (body.rateOnFirstGr !== undefined) body.rateOnFirstGr = Boolean(body.rateOnFirstGr);
        if (body.billingDateManual !== undefined) body.billingDateManual = Boolean(body.billingDateManual);
        if (body.blacklisted !== undefined) body.blacklisted = Boolean(body.blacklisted);
        if (body.supplementaryBillWithoutMainBill !== undefined) body.supplementaryBillWithoutMainBill = Boolean(body.supplementaryBillWithoutMainBill);
        if (body.isRateChartLocked !== undefined) body.isRateChartLocked = Boolean(body.isRateChartLocked);
        if (body.isCNSAddAllowed !== undefined) body.isCNSAddAllowed = Boolean(body.isCNSAddAllowed);
        if (body.orderBreakAllowed !== undefined) body.orderBreakAllowed = Boolean(body.orderBreakAllowed);
        if (body.multiCNAllowed !== undefined) body.multiCNAllowed = Boolean(body.multiCNAllowed);
        if (body.CNBreakAllowed !== undefined) body.CNBreakAllowed = Boolean(body.CNBreakAllowed);
        if (body.autoCodeGenerated !== undefined) body.autoCodeGenerated = Boolean(body.autoCodeGenerated);

        // 13. Delete Transient Lookup Fields
        delete body.companyType;
        delete body.companyTypeName;
        delete body.category;
        delete body.categoryName;
        delete body.payCategory;
        delete body.customerGroup;
        delete body.customerGroupName;
        delete body.customerGroupCode;
        delete body.LOB;
        delete body.lob;
        delete body.LOBName;
        delete body.lobName;
        delete body.salesPerson;
        delete body.salesPersonName;
        delete body.salesPersonCode;
        delete body.accountManager;
        delete body.accountManagerName;
        delete body.accountManagerCode;
        delete body.country;
        delete body.countryName;
        delete body.countryCode;
        delete body.state;
        delete body.stateName;
        delete body.stateCode;
        delete body.city;
        delete body.cityName;
        delete body.postalCode;
        delete body.pincode;

        // 14. Delegate to customerService.addCustomer for transactional creation & linked user
        return await customerService.addCustomer(body);

    } catch (err) {
        throw commonErrorHandler(err, "Customer", "addCustomer");
    }
};

standardService.addItem = async (body) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Validate & Normalize Item Name
        const itemName = String(body.itemName || "").trim();
        if (!itemName) {
            throw AppError.badRequest("Item Name is required.");
        }
        body.itemName = itemName;

        // 2. Validate & Normalize Item Code
        const itemCode = String(body.itemCode || "").trim();
        if (!itemCode) {
            throw AppError.badRequest("Item Code is required.");
        }
        body.itemCode = itemCode;

        // 3. Extract lookup strings
        const goodsServiceLookup = String(body.goodsService || body.goodsServiceName || body.itemNature || "").trim();
        if (!goodsServiceLookup && !body.goodsServiceId) {
            throw AppError.badRequest("Item Nature / Goods Service is required.");
        }

        const itemTypeLookup = String(body.itemType || body.itemTypeName || "").trim();
        if (!itemTypeLookup && !body.itemTypeId) {
            throw AppError.badRequest("Item Type is required.");
        }

        const purposeLookup = String(body.purpose || body.purposeName || "").trim();
        if (!purposeLookup && !body.purposeId) {
            throw AppError.badRequest("Purpose is required.");
        }

        const itemGroupLookup = String(body.itemGroup || body.itemGroupName || body.itemGroupCode || "").trim();
        const itemSubGroupLookup = String(body.itemSubGroup || body.itemSubGroupName || body.itemSubGroupCode || "").trim();
        const makeLookup = String(body.make || body.oem || body.makeName || body.oemName || "").trim();
        const modelLookup = String(body.model || body.modelName || "").trim();
        const accountLookup = String(body.account || body.accountName || body.ledgerAccount || "").trim();
        const hsnLookup = String(body.hsnSacCode || body.hsnCode || "").trim();
        const trackingMethodLookup = String(body.invTrackingMethod || body.invTrackingMethodName || "").trim();
        const vendorLookup = String(body.preferredVendor || body.preferredVendorName || body.preferredVendorCode || "").trim();
        const workGroupLookup = String(body.workGroup || body.workGroupName || "").trim();
        const workSubGroupLookup = String(body.workSubGroup || body.workSubGroupName || "").trim();
        const afterUseLookup = String(body.afterUse || body.afterUseName || "").trim();
        const metalTypeLookup = String(body.metalType || body.metalTypeName || "").trim();
        const assetTypeLookup = String(body.assetType || body.assetTypeName || "").trim();
        const depMethodLookup = String(body.depreciationMethod || body.depreciationMethodName || "").trim();
        const usedInLookup = String(body.usedInItemCode || body.usedInItem || "").trim();

        // 4. Build Batched General Code Filters
        const generalCodeFilters = [];
        if (goodsServiceLookup) {
            generalCodeFilters.push({ codeType: "GoodsService", codeValue: { equals: goodsServiceLookup, mode: "insensitive" } });
        }
        if (itemTypeLookup) {
            generalCodeFilters.push({ codeType: "ItemType", codeValue: { equals: itemTypeLookup, mode: "insensitive" } });
        }
        if (purposeLookup) {
            generalCodeFilters.push({ codeType: "ItemPurpose", codeValue: { equals: purposeLookup, mode: "insensitive" } });
        }
        if (trackingMethodLookup) {
            generalCodeFilters.push({ codeType: "ItemInvTrackingMethod", codeValue: { equals: trackingMethodLookup, mode: "insensitive" } });
        }
        if (afterUseLookup) {
            generalCodeFilters.push({ codeType: "ItemAfterUse", codeValue: { equals: afterUseLookup, mode: "insensitive" } });
        }
        if (metalTypeLookup) {
            generalCodeFilters.push({ codeType: "MetalType", codeValue: { equals: metalTypeLookup, mode: "insensitive" } });
        }
        if (assetTypeLookup) {
            generalCodeFilters.push({ codeValue: { equals: assetTypeLookup, mode: "insensitive" } });
        }
        if (depMethodLookup) {
            generalCodeFilters.push({ codeType: "ItemFADepreciationMethod", codeValue: { equals: depMethodLookup, mode: "insensitive" } });
        }

        // 5. Execute ALL lookups and duplicate checks concurrently in ONE Promise.all
        const [
            existingItems,
            generalCodes,
            groupRecord,
            subGroupRecord,
            oemRecord,
            modelRecord,
            accountRecord,
            hsnRecord,
            vendorRecord,
            wgRecord,
            wsgRecord,
            usedInRecord,
            autoItemId,
        ] = await Promise.all([
            // Duplicate itemCode and itemName check (Combined 1 query)
            prisma.MST_INV_Item.findMany({
                where: {
                    deleted: false,
                    ...clientWhere,
                    ...(companyId ? { companyId } : {}),
                    OR: [
                        { itemCode: { equals: itemCode, mode: "insensitive" } },
                        { itemName: { equals: itemName, mode: "insensitive" } },
                    ],
                },
                select: { id: true, itemCode: true, itemName: true },
            }),

            // Batched General Codes (Combined 1 query)
            generalCodeFilters.length > 0
                ? prisma.MST_GBL_GeneralCode.findMany({
                    where: {
                        deleted: false,
                        OR: generalCodeFilters,
                    },
                    select: { id: true, codeType: true, codeValue: true },
                })
                : Promise.resolve([]),

            // Item Group
            itemGroupLookup
                ? resolveItemGroup(prisma, itemGroupLookup, clientWhere, companyId)
                : Promise.resolve(null),

            // Item Sub Group
            itemSubGroupLookup
                ? resolveItemSubGroup(prisma, itemSubGroupLookup, clientWhere, companyId)
                : Promise.resolve(null),

            // OEM / Make
            makeLookup
                ? resolveOem(prisma, makeLookup, clientWhere, companyId)
                : Promise.resolve(null),

            // Model
            modelLookup
                ? resolveProductModel(prisma, modelLookup, null, clientWhere, companyId)
                : Promise.resolve(null),

            // Account Ledger
            accountLookup
                ? prisma.MST_ACT_AccountMaster.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { accountName: { equals: accountLookup, mode: "insensitive" } },
                        ],
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                })
                : Promise.resolve(null),

            // HSN / SAC Code
            hsnLookup
                ? prisma.MST_INV_HsnCode.findFirst({
                    where: {
                        hsnSacCode: { equals: hsnLookup, mode: "insensitive" },
                    },
                })
                : Promise.resolve(null),

            // Preferred Vendor
            vendorLookup
                ? resolveVendor(prisma, vendorLookup, clientWhere, companyId)
                : Promise.resolve(null),

            // Work Group
            workGroupLookup
                ? prisma.MST_FLT_Item_Work_Group.findFirst({
                    where: {
                        itemWorkGroupName: { equals: workGroupLookup, mode: "insensitive" },
                        deleted: false,
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                })
                : Promise.resolve(null),

            // Work Sub Group
            workSubGroupLookup
                ? prisma.MST_FLT_Item_Work_Sub_Group.findFirst({
                    where: {
                        itemWorkSubGroupName: { equals: workSubGroupLookup, mode: "insensitive" },
                        deleted: false,
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                })
                : Promise.resolve(null),

            // Used In Item Code
            usedInLookup
                ? prisma.MST_INV_Item.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { itemCode: { equals: usedInLookup, mode: "insensitive" } },
                            { itemId: { equals: usedInLookup, mode: "insensitive" } },
                            { nameCode: { equals: usedInLookup, mode: "insensitive" } },
                        ],
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                })
                : Promise.resolve(null),

            // Auto-generate itemId
            commonUtil.autoGenerateCode("MST_INV_Item", "ITEM", "itemId", clientId, companyId),
        ]);

        // 6. Check Duplicate Results
        for (const item of existingItems) {
            if (item.itemCode && item.itemCode.toLowerCase() === itemCode.toLowerCase()) {
                throw AppError.badRequest(`Item Code '${itemCode}' already exists.`);
            }
            if (item.itemName && item.itemName.toLowerCase() === itemName.toLowerCase()) {
                throw AppError.badRequest(`Item Name '${itemName}' already exists.`);
            }
        }

        // Helper to match batched general codes in memory
        const findGeneralCode = (codeType, lookupVal) => {
            const lower = lookupVal.toLowerCase();
            return generalCodes.find(gc =>
                (!codeType || (gc.codeType && gc.codeType.toLowerCase() === codeType.toLowerCase())) &&
                gc.codeValue && gc.codeValue.toLowerCase() === lower
            );
        };

        // 7. Resolve Mandatory General Codes
        if (goodsServiceLookup) {
            const record = findGeneralCode("GoodsService", goodsServiceLookup);
            if (!record) {
                throw AppError.notFound(`Goods / Service '${goodsServiceLookup}' not found.`);
            }
            body.goodsServiceId = record.id;
        }

        if (itemTypeLookup) {
            const record = findGeneralCode("ItemType", itemTypeLookup);
            if (!record) {
                throw AppError.notFound(`Item Type '${itemTypeLookup}' not found.`);
            }
            body.itemTypeId = record.id;
        }

        if (purposeLookup) {
            const record = findGeneralCode("ItemPurpose", purposeLookup);
            if (!record) {
                throw AppError.notFound(`Purpose '${purposeLookup}' not found.`);
            }
            body.purposeId = record.id;
        }

        // 8. Resolve Optional General Codes
        if (trackingMethodLookup) {
            const record = findGeneralCode("ItemInvTrackingMethod", trackingMethodLookup);
            if (!record) {
                throw AppError.notFound(`Inventory Tracking Method '${trackingMethodLookup}' not found.`);
            }
            body.invTrackingMethodId = record.id;
        }

        if (afterUseLookup) {
            const record = findGeneralCode("ItemAfterUse", afterUseLookup);
            if (!record) {
                throw AppError.notFound(`After Use '${afterUseLookup}' not found.`);
            }
            body.afterUseId = record.id;
        }

        if (metalTypeLookup) {
            const record = findGeneralCode("MetalType", metalTypeLookup);
            if (!record) {
                throw AppError.notFound(`Metal Type '${metalTypeLookup}' not found.`);
            }
            body.metalTypeId = record.id;
        }

        if (assetTypeLookup) {
            const record = findGeneralCode(null, assetTypeLookup);
            if (!record) {
                throw AppError.notFound(`Asset Type '${assetTypeLookup}' not found.`);
            }
            body.assetTypeId = record.id;
        }

        if (depMethodLookup) {
            const record = findGeneralCode("ItemFADepreciationMethod", depMethodLookup);
            if (!record) {
                throw AppError.notFound(`Depreciation Method '${depMethodLookup}' not found.`);
            }
            body.depreciationMethodId = record.id;
        }

        // 9. Assign Item Group & Sub Group
        if (itemGroupLookup) {
            if (!groupRecord) {
                throw AppError.notFound(`Item Group '${itemGroupLookup}' not found.`);
            }
            body.itemGroupId = groupRecord.id;
        }

        if (itemSubGroupLookup) {
            if (!subGroupRecord) {
                throw AppError.notFound(`Item Sub Group '${itemSubGroupLookup}' not found.`);
            }
            if (body.itemGroupId && subGroupRecord.itemGroupId && subGroupRecord.itemGroupId !== body.itemGroupId) {
                throw AppError.badRequest(`Item Sub Group '${itemSubGroupLookup}' does not belong to the specified Item Group.`);
            }
            body.itemSubGroupId = subGroupRecord.id;
            if (!body.itemGroupId && subGroupRecord.itemGroupId) {
                body.itemGroupId = subGroupRecord.itemGroupId;
            }
        }

        // 10. Assign OEM / Make & Model
        if (makeLookup) {
            if (!oemRecord) {
                throw AppError.notFound(`OEM / Make '${makeLookup}' not found.`);
            }
            body.makeId = oemRecord.id;
        }

        if (modelLookup) {
            if (!modelRecord) {
                throw AppError.notFound(`Model '${modelLookup}' not found.`);
            }
            if (body.makeId && modelRecord.makeId && modelRecord.makeId !== body.makeId) {
                throw AppError.badRequest(`Model '${modelLookup}' does not belong to the specified Make.`);
            }
            body.modelId = modelRecord.id;
            if (!body.makeId && modelRecord.makeId) {
                body.makeId = modelRecord.makeId;
            }
        }

        // 11. Assign Account Ledger
        if (accountLookup) {
            if (!accountRecord) {
                throw AppError.notFound(`Account Ledger '${accountLookup}' not found.`);
            }
            body.accountId = accountRecord.id;
        }

        // 12. Assign HSN Code
        if (hsnLookup) {
            if (!hsnRecord) {
                throw AppError.notFound(`HSN/SAC Code '${hsnLookup}' not found.`);
            }
            body.hsnSacCodeId = hsnRecord.id;
        }

        // 13. Assign Preferred Vendor
        if (vendorLookup) {
            if (!vendorRecord) {
                throw AppError.notFound(`Preferred Vendor '${vendorLookup}' not found.`);
            }
            body.preferredVendorId = vendorRecord.id;
        }

        // 14. Assign Work Group & Sub Group
        if (workGroupLookup) {
            if (!wgRecord) {
                throw AppError.notFound(`Work Group '${workGroupLookup}' not found.`);
            }
            body.workGroupId = wgRecord.id;
        }

        if (workSubGroupLookup) {
            if (!wsgRecord) {
                throw AppError.notFound(`Work Sub Group '${workSubGroupLookup}' not found.`);
            }
            if (body.workGroupId && wsgRecord.itemWorkGroupId && wsgRecord.itemWorkGroupId !== body.workGroupId) {
                throw AppError.badRequest(`Work Sub Group '${workSubGroupLookup}' does not belong to the specified Work Group.`);
            }
            body.workSubGroupId = wsgRecord.id;
            if (!body.workGroupId && wsgRecord.itemWorkGroupId) {
                body.workGroupId = wsgRecord.itemWorkGroupId;
            }
        }

        // 15. Assign Used In Item
        if (usedInLookup) {
            if (!usedInRecord) {
                throw AppError.notFound(`Used In Item '${usedInLookup}' not found.`);
            }
            body.usedInItemCodeId = usedInRecord.id;
        }

        // 16. Normalize Numbers
        if (body.weightKg !== undefined && body.weightKg !== null && body.weightKg !== "") body.weightKg = parseFloat(body.weightKg);
        if (body.volume !== undefined && body.volume !== null && body.volume !== "") body.volume = parseFloat(body.volume);
        if (body.minStockLevel !== undefined && body.minStockLevel !== null && body.minStockLevel !== "") body.minStockLevel = parseInt(body.minStockLevel, 10);
        if (body.maxStockLevel !== undefined && body.maxStockLevel !== null && body.maxStockLevel !== "") body.maxStockLevel = parseInt(body.maxStockLevel, 10);
        if (body.reorderLevel !== undefined && body.reorderLevel !== null && body.reorderLevel !== "") body.reorderLevel = parseInt(body.reorderLevel, 10);
        if (body.reorderQty !== undefined && body.reorderQty !== null && body.reorderQty !== "") body.reorderQty = parseInt(body.reorderQty, 10);
        if (body.leadTime !== undefined && body.leadTime !== null && body.leadTime !== "") body.leadTime = parseInt(body.leadTime, 10);
        if (body.safetyStock !== undefined && body.safetyStock !== null && body.safetyStock !== "") body.safetyStock = parseInt(body.safetyStock, 10);
        if (body.purchasePrice !== undefined && body.purchasePrice !== null && body.purchasePrice !== "") body.purchasePrice = parseFloat(body.purchasePrice);
        if (body.vendorLeadTime !== undefined && body.vendorLeadTime !== null && body.vendorLeadTime !== "") body.vendorLeadTime = parseInt(body.vendorLeadTime, 10);
        if (body.moq !== undefined && body.moq !== null && body.moq !== "") body.moq = parseInt(body.moq, 10);
        if (body.warrantyPeriod !== undefined && body.warrantyPeriod !== null && body.warrantyPeriod !== "") body.warrantyPeriod = parseInt(body.warrantyPeriod, 10);
        if (body.expectedLife !== undefined && body.expectedLife !== null && body.expectedLife !== "") body.expectedLife = parseInt(body.expectedLife, 10);
        if (body.deadStockDays !== undefined && body.deadStockDays !== null && body.deadStockDays !== "") body.deadStockDays = parseInt(body.deadStockDays, 10);
        if (body.MRP !== undefined && body.MRP !== null && body.MRP !== "") body.MRP = parseFloat(body.MRP);
        if (body.openingRate !== undefined && body.openingRate !== null && body.openingRate !== "") body.openingRate = parseFloat(body.openingRate);
        if (body.discount !== undefined && body.discount !== null && body.discount !== "") body.discount = parseFloat(body.discount);
        if (body.expectedLifeKms !== undefined && body.expectedLifeKms !== null && body.expectedLifeKms !== "") body.expectedLifeKms = parseFloat(body.expectedLifeKms);
        if (body.expectedLifeMonths !== undefined && body.expectedLifeMonths !== null && body.expectedLifeMonths !== "") body.expectedLifeMonths = parseInt(body.expectedLifeMonths, 10);

        // 17. Normalize Booleans
        if (body.ghu !== undefined) body.ghu = Boolean(body.ghu);
        if (body.serialNumber !== undefined) body.serialNumber = Boolean(body.serialNumber);
        if (body.invTracking !== undefined) body.invTracking = Boolean(body.invTracking);
        if (body.isFixedAsset !== undefined) body.isFixedAsset = Boolean(body.isFixedAsset);
        if (body.used !== undefined) body.used = Boolean(body.used);
        if (body.isActive !== undefined) body.isActive = Boolean(body.isActive);

        // 18. Auto-generate itemId & construct nameCode
        body.itemId = autoItemId;
        body.nameCode = `${body.itemName} (${autoItemId})`;

        // 19. Delete Transient Lookup Fields
        delete body.goodsService;
        delete body.goodsServiceName;
        delete body.itemNature;
        delete body.itemType;
        delete body.itemTypeName;
        delete body.purpose;
        delete body.purposeName;
        delete body.itemGroup;
        delete body.itemGroupName;
        delete body.itemGroupCode;
        delete body.itemSubGroup;
        delete body.itemSubGroupName;
        delete body.itemSubGroupCode;
        delete body.make;
        delete body.oem;
        delete body.makeName;
        delete body.oemName;
        delete body.model;
        delete body.modelName;
        delete body.account;
        delete body.accountName;
        delete body.ledgerAccount;
        delete body.hsnSacCode;
        delete body.hsnCode;
        delete body.invTrackingMethod;
        delete body.invTrackingMethodName;
        delete body.preferredVendor;
        delete body.preferredVendorName;
        delete body.preferredVendorCode;
        delete body.workGroup;
        delete body.workGroupName;
        delete body.workSubGroup;
        delete body.workSubGroupName;
        delete body.afterUse;
        delete body.afterUseName;
        delete body.metalType;
        delete body.metalTypeName;
        delete body.assetType;
        delete body.assetTypeName;
        delete body.depreciationMethod;
        delete body.depreciationMethodName;
        delete body.usedInItemCode;
        delete body.usedInItem;
        if (body.remarks !== undefined && !body.description) {
            body.description = body.remarks;
        }
        delete body.remarks;

        // 20. Create Item in DB
        const createdRecord = await prisma.MST_INV_Item.create({
            data: body,
        });

        return {
            message: "Item added successfully",
            data: createdRecord,
        };

    } catch (err) {
        throw commonErrorHandler(err, "Item", "addItem");
    }
};

standardService.addGSRN = async (body, user) => {
    try {
        const clientId = body.clientId || user?.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Basic Payload Validation
        const rawDetails = body.gsrnDetails || body.items;
        if (!Array.isArray(rawDetails) || !rawDetails.length) {
            throw AppError.badRequest("gsrnDetails must be a non-empty array.");
        }

        const vendorLookup = String(body.vendor || body.vendorName || body.vendorCode || "").trim();
        if (!vendorLookup) {
            throw AppError.badRequest("Vendor is required.");
        }

        const branchLookup = String(body.branch || body.branchName || body.branchCode || user?.branchId || "").trim();
        if (!branchLookup) {
            throw AppError.badRequest("Branch is required.");
        }

        const storeLookup = String(body.store || body.storeName || "").trim();
        if (!storeLookup) {
            throw AppError.badRequest("Store is required.");
        }

        // 2. Resolve Vendor & Branch
        const [vendor, branch] = await Promise.all([
            resolveVendor(prisma, vendorLookup, clientWhere, companyId, `Vendor '${vendorLookup}' not found.`),
            resolveBranch(prisma, branchLookup, clientId, companyId, `Branch '${branchLookup}' not found.`),
        ]);
        body.vendorId = vendor.id;
        body.branchId = branch.id;

        // 3. Resolve Header Masters
        const basisLookup = String(body.gsrnBasis || body.gsrnBasisName || "").trim();
        const natureLookup = String(body.itemNature || body.itemNatureName || "Goods").trim();
        const groupLookup = String(body.itemGroup || body.itemGroupName || body.itemGroupCode || "").trim();

        const [store, manualType, basisRecord, natureRecord, groupRecord] = await Promise.all([
            resolveStore(prisma, storeLookup, branch.id, clientWhere, companyId, `Store '${storeLookup}' not found.`),
            prisma.MST_GBL_GeneralCode.findFirst({
                where: { codeType: "GSRNType", codeValue: "Manual", deleted: false },
                select: { id: true },
            }),
            basisLookup
                ? prisma.MST_GBL_GeneralCode.findFirst({
                    where: { deleted: false, codeType: "GSRNBasis", codeValue: { equals: basisLookup, mode: "insensitive" } },
                    select: { id: true },
                })
                : Promise.resolve(null),
            prisma.MST_GBL_GeneralCode.findFirst({
                where: { deleted: false, codeType: "ItemNature", codeValue: { equals: natureLookup, mode: "insensitive" } },
                select: { id: true },
            }),
            groupLookup
                ? resolveItemGroup(prisma, groupLookup, clientWhere, companyId, `Item Group '${groupLookup}' not found.`)
                : Promise.resolve(null),
        ]);

        body.storeId = store.id;
        if (manualType) body.gsrnTypeId = manualType.id;
        if (basisRecord) body.gsrnBasisId = basisRecord.id;
        if (natureRecord) body.itemNatureId = natureRecord.id;
        if (groupRecord) body.itemGroupId = groupRecord.id;

        // 4. Batch-Fetch Line Item Masters to Eliminate N+1 DB Queries
        const itemLookups = [...new Set(
            rawDetails.map((r) => String(r.itemId || r.itemCode || r.itemName || "").trim()).filter(Boolean)
        )];
        if (!itemLookups.length) {
            throw AppError.badRequest("Items are required in gsrnDetails.");
        }

        const itemConditions = [];
        for (const lookup of itemLookups) {
            itemConditions.push(
                { id: lookup },
                { itemCode: { equals: lookup, mode: "insensitive" } },
                { itemName: { equals: lookup, mode: "insensitive" } }
            );
        }

        const subGroupLookups = [...new Set(
            rawDetails.map((r) => String(r.itemSubGroup || r.itemSubGroupName || r.itemSubGroupCode || "").trim()).filter(Boolean)
        )];
        const subGroupConditions = [];
        for (const lookup of subGroupLookups) {
            subGroupConditions.push(
                { id: lookup },
                { itemSubGroupName: { equals: lookup, mode: "insensitive" } },
                { itemSubGroupCode: { equals: lookup, mode: "insensitive" } }
            );
        }

        const [items, subGroups, stockStatuses, inventoryStatuses] = await Promise.all([
            prisma.MST_INV_Item.findMany({
                where: {
                    deleted: false,
                    OR: itemConditions,
                    ...clientWhere,
                },
                include: {
                    itemSubGroup: { select: { id: true, nameCode: true } },
                    itemGroup: { select: { id: true, nameCode: true } },
                    make: { select: { id: true, nameCode: true } },
                },
            }),
            subGroupConditions.length
                ? prisma.MST_INV_Item_Sub_Group.findMany({
                    where: { deleted: false, OR: subGroupConditions },
                    select: { id: true, itemSubGroupName: true, itemSubGroupCode: true },
                })
                : Promise.resolve([]),
            prisma.MST_GBL_Stock_Status.findMany({
                where: { deleted: false },
                select: { id: true, status: true, code: true },
            }),
            prisma.MST_GBL_Inventory_Status.findMany({
                where: { deleted: false },
                select: { id: true, status: true, code: true, nameCode: true },
            }),
        ]);

        // Build Fast O(1) In-Memory Lookup Maps
        const itemMap = new Map();
        for (const item of items) {
            if (item.id) itemMap.set(item.id.toLowerCase(), item);
            if (item.itemCode) itemMap.set(item.itemCode.toLowerCase(), item);
            if (item.itemName) itemMap.set(item.itemName.toLowerCase(), item);
        }

        const subGroupMap = new Map();
        for (const sg of subGroups) {
            if (sg.id) subGroupMap.set(sg.id.toLowerCase(), sg);
            if (sg.itemSubGroupName) subGroupMap.set(sg.itemSubGroupName.toLowerCase(), sg);
            if (sg.itemSubGroupCode) subGroupMap.set(sg.itemSubGroupCode.toLowerCase(), sg);
        }

        const defaultStockStatus = stockStatuses.find(
            (s) => s.status?.toLowerCase() === "available" || s.code?.toLowerCase() === "available" || s.code?.toLowerCase() === "avl"
        );
        const stockStatusMap = new Map();
        for (const st of stockStatuses) {
            if (st.id) stockStatusMap.set(st.id.toLowerCase(), st);
            if (st.status) stockStatusMap.set(st.status.toLowerCase(), st);
            if (st.code) stockStatusMap.set(st.code.toLowerCase(), st);
        }

        const defaultInventoryStatus = inventoryStatuses.find(
            (s) => s.status?.toLowerCase() === "new" || s.code?.toLowerCase() === "new"
        ) || inventoryStatuses[0];
        const inventoryStatusMap = new Map();
        for (const inv of inventoryStatuses) {
            if (inv.id) inventoryStatusMap.set(inv.id.toLowerCase(), inv);
            if (inv.status) inventoryStatusMap.set(inv.status.toLowerCase(), inv);
            if (inv.code) inventoryStatusMap.set(inv.code.toLowerCase(), inv);
            if (inv.nameCode) inventoryStatusMap.set(inv.nameCode.toLowerCase(), inv);
        }

        // 5. Normalize Details In-Memory (Zero DB queries inside loop)
        const normalizedDetails = [];
        for (let index = 0; index < rawDetails.length; index++) {
            const row = rawDetails[index];
            const itemLookup = String(row.itemId || row.itemCode || row.itemName || "").trim();
            if (!itemLookup) {
                throw AppError.badRequest(`Item is required in line ${index + 1}.`);
            }

            const item = itemMap.get(itemLookup.toLowerCase());
            if (!item) {
                throw AppError.notFound(`Item '${itemLookup}' not found.`);
            }

            // Resolve SubGroup
            let itemSubGroupId = row.itemSubGroupId || item.itemSubGroupId || item.itemSubGroup?.id;
            if (!itemSubGroupId && (row.itemSubGroup || row.itemSubGroupName || row.itemSubGroupCode)) {
                const sgLookup = String(row.itemSubGroup || row.itemSubGroupName || row.itemSubGroupCode).trim();
                const matchedSg = subGroupMap.get(sgLookup.toLowerCase());
                if (matchedSg) itemSubGroupId = matchedSg.id;
            }
            if (!itemSubGroupId) {
                throw AppError.badRequest(`Item Sub Group could not be resolved for item '${item.itemCode}'.`);
            }

            // Infer header itemGroupId from first line if not specified at header
            if (!body.itemGroupId) {
                body.itemGroupId = item.itemGroupId || item.itemGroup?.id;
            }

            // Resolve Stock Status
            let itemStatusId = row.itemStatusId;
            const statusLookup = String(row.itemStatus || row.itemStatusName || row.itemStatusCode || "").trim();
            if (statusLookup) {
                const matchedStockStatus = stockStatusMap.get(statusLookup.toLowerCase());
                if (matchedStockStatus) itemStatusId = matchedStockStatus.id;
            }
            if (!itemStatusId) {
                itemStatusId = defaultStockStatus?.id;
            }
            if (!itemStatusId) {
                throw AppError.notFound("Stock status 'Available' not found in master.");
            }

            // Resolve Inventory Status
            let invStatusId = row.invStatusId;
            const invLookup = String(row.invStatus || row.invStatusName || row.invStatusCode || "").trim();
            if (invLookup) {
                const matchedInvStatus = inventoryStatusMap.get(invLookup.toLowerCase());
                if (matchedInvStatus) {
                    invStatusId = matchedInvStatus.id;
                } else {
                    throw AppError.notFound(`Inventory status '${invLookup}' not found in master.`);
                }
            }
            if (!invStatusId) {
                invStatusId = defaultInventoryStatus?.id || null;
            }

            // Quantities & Pricing
            const gsrnQty = Number(row.gsrnQty !== undefined ? row.gsrnQty : row.qty);
            if (!Number.isFinite(gsrnQty) || gsrnQty <= 0) {
                throw AppError.badRequest(`gsrnQty must be greater than 0 for item '${item.itemCode}'.`);
            }

            const gsrnUom = String(row.gsrnUom || row.uom || item.uom || item.inWardUnit || "NOS").trim();
            const poQuantity = Number(row.poQuantity !== undefined ? row.poQuantity : gsrnQty);
            const poUom = String(row.poUom || gsrnUom).trim();
            const receivedQty = Number(row.receivedQty !== undefined ? row.receivedQty : gsrnQty);
            const balanceQty = Number(row.balanceQty !== undefined ? row.balanceQty : Math.max(0, poQuantity - receivedQty));

            const gsrnRate = Number(row.gsrnRate !== undefined ? row.gsrnRate : (row.rate !== undefined ? row.rate : (item.purchasePrice || 0)));
            const amountWithoutTax = Number(row.amountWithoutTax !== undefined ? row.amountWithoutTax : (gsrnQty * gsrnRate));
            const igst = Number(row.igst || 0);
            const cgst = Number(row.cgst || 0);
            const sgst = Number(row.sgst || 0);
            const amount = Number(row.amount !== undefined ? row.amount : (amountWithoutTax + igst + cgst + sgst));

            // Serial Number Validation
            const serialNo = Array.isArray(row.serialNo)
                ? row.serialNo
                : (Array.isArray(row.serials) ? row.serials : (typeof row.serialNo === "string" && row.serialNo.trim() ? [row.serialNo.trim()] : []));

            if (item.serialNumber && serialNo.length !== gsrnQty) {
                throw AppError.badRequest(
                    `Serial numbers count (${serialNo.length}) must match gsrnQty (${gsrnQty}) for serialized item '${item.itemCode}'.`
                );
            }

            normalizedDetails.push({
                srNo: row.srNo ? parseInt(row.srNo, 10) : index + 1,
                itemId: item.id,
                itemCode: item.itemCode,
                itemDescription: row.itemDescription || item.description || item.itemName,
                itemSubGroupId,
                poQuantity,
                poUom,
                receivedQty,
                balanceQty,
                gsrnQty,
                gsrnUom,
                gsrnRate,
                amountWithoutTax,
                igst,
                cgst,
                sgst,
                amount,
                itemStatusId,
                invStatusId: invStatusId || null,
                remarks: row.remarks || null,
                make: row.make || item.make?.name || null,
                serialNo,
            });
        }

        if (!body.itemGroupId) {
            throw AppError.badRequest("Item Group is required.");
        }

        // 6. Finalize Header Fields (Manual GSRN: isPo = false, poId = null)
        body.gsrnDetails = normalizedDetails;
        body.isPo = false;
        body.poId = null;
        body.gsrnDate = body.gsrnDate ? new Date(body.gsrnDate) : new Date();
        body.deliveryChallan = body.deliveryChallan || null;
        body.deliveryChallanDate = body.deliveryChallanDate ? new Date(body.deliveryChallanDate) : null;
        body.invoice = body.invoice || body.vendorBillNo || null;
        body.invoiceDate = (body.invoiceDate || body.vendorBillDate) ? new Date(body.invoiceDate || body.vendorBillDate) : null;
        body.description = body.description || body.remarks || "Manual GSRN created via Standard API";
        body.submit = body.submit !== undefined ? Boolean(body.submit) : true;

        // 7. Clean up Transient Lookup Fields
        const TRANSIENT_FIELDS = [
            "items", "vendor", "vendorName", "vendorCode",
            "branch", "branchName", "branchCode",
            "store", "storeName", "storeCode",
            "itemGroup", "itemGroupName", "itemGroupCode",
            "itemNature", "itemNatureName",
            "goodsService", "goodsServiceName",
            "gsrnBasis", "gsrnBasisName",
            "gsrnType", "gsrnTypeName",
            "poNo", "poNumber",
            "vendorBillNo", "vendorBillDate",
            "remarks",
        ];
        for (const key of TRANSIENT_FIELDS) {
            delete body[key];
        }

        // 8. Delegate to Core gsrnService with direct approval (no approval flow) 
        const result = await gsrnService.addAndSubmitGsrn(body, user, { directApprove: true, headerOnly: true });

        if (result && result.data) {
            const { vendor, store, status, po, gsrnDetails, gsrnSerial, ...headerData } = result.data;
            return {
                message: result.message,
                data: headerData,
            };
        }

        return result;

    } catch (err) {
        throw commonErrorHandler(err, "GSRN", "addGSRN");
    }
};

standardService.addISTN = async (body, user) => {
    try {
        const clientId = body.clientId || user?.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId === 1000 ? { clientId } : { clientId: { in: [clientId, 1000] } };

        // 1. Resolve Branches in parallel
        const fromBranchLookup = String(body.fromLocation || body.fromBranch || "").trim();
        const toBranchLookup = String(body.toLocation || body.toBranch || "").trim();

        if (!fromBranchLookup) throw AppError.badRequest("From location is required.");
        if (!toBranchLookup) throw AppError.badRequest("To location is required.");

        const [fromBranch, toBranch] = await Promise.all([
            resolveBranch(prisma, fromBranchLookup, clientId, companyId, `From branch '${fromBranchLookup}' not found.`),
            resolveBranch(prisma, toBranchLookup, clientId, companyId, `To branch '${toBranchLookup}' not found.`),
        ]);

        if (fromBranch.id === toBranch.id) {
            throw AppError.badRequest("From location and To location branches cannot be the same.");
        }

        body.fromLocationId = fromBranch.id;
        body.toLocationId = toBranch.id;
        body.branchId = fromBranch.id;

        // 2. Resolve Stores & Item Group in parallel using reusable resolvers
        const fromStoreLookup = String(body.fromStore || body.fromStoreName || "").trim();
        const toStoreLookup = String(body.toStore || body.toStoreName || "").trim();
        const groupLookup = String(body.itemGroup || body.itemGroupName || "").trim();

        if (!fromStoreLookup) {
            throw AppError.badRequest("From store is required.");
        }

        const [fromStore, toStore, itemGroup] = await Promise.all([
            resolveStore(prisma, fromStoreLookup, fromBranch.id, clientWhere, companyId, `From store '${fromStoreLookup}' not found for branch '${fromBranch.branchName || fromBranchLookup}'.`),
            toStoreLookup
                ? resolveStore(prisma, toStoreLookup, toBranch.id, clientWhere, companyId, `To store '${toStoreLookup}' not found for branch '${toBranch.branchName || toBranchLookup}'.`)
                : prisma.MST_INV_Store.findFirst({
                    where: { deleted: false, locationId: toBranch.id, ...clientWhere, ...(companyId ? { companyId } : {}) },
                    select: { id: true },
                }),
            groupLookup
                ? resolveItemGroup(prisma, groupLookup, clientWhere, companyId, `Item group '${groupLookup}' not found.`)
                : Promise.resolve(null),
        ]);

        body.fromStoreId = fromStore.id;
        if (toStore?.id) {
            body.toStoreId = toStore.id;
        }
        let itemGroupId = itemGroup?.id || null;

        // 6. Validate & Batch-Resolve Line Items
        const rawLines = Array.isArray(body.lines) ? body.lines : (Array.isArray(body.items) ? body.items : []);
        if (!rawLines.length) {
            throw AppError.badRequest("Lines array cannot be empty.");
        }

        const itemConditions = [];
        const subGroupConditions = [];
        const itemLookups = new Set();
        const subGroupLookups = new Set();

        for (const row of rawLines) {
            const itemKey = String(row.item || row.itemCode || row.itemName || "").trim();
            if (itemKey) itemLookups.add(itemKey);

            const sgKey = String(row.itemSubGroup || row.itemSubGroupName || row.itemSubGroupCode || "").trim();
            if (sgKey) subGroupLookups.add(sgKey);
        }

        if (!itemLookups.size) {
            throw AppError.badRequest("Lines must contain valid item identifiers.");
        }

        for (const lookup of itemLookups) {
            itemConditions.push(
                { itemCode: { equals: lookup, mode: "insensitive" } },
                { itemName: { equals: lookup, mode: "insensitive" } },
                { nameCode: { equals: lookup, mode: "insensitive" } }
            );
        }

        for (const lookup of subGroupLookups) {
            subGroupConditions.push(
                { itemSubGroupName: { equals: lookup, mode: "insensitive" } },
                { itemSubGroupCode: { equals: lookup, mode: "insensitive" } }
            );
        }
        console.log(itemConditions, "itemConditions")
        const [items, subGroups, stockStatuses, inventoryStatuses] = await Promise.all([
            prisma.MST_INV_Item.findMany({
                where: {
                    deleted: false,
                    OR: itemConditions,
                    ...clientWhere,
                },
                include: {
                    itemSubGroup: { select: { id: true, nameCode: true, itemSubGroupName: true } },
                    itemGroup: { select: { id: true, nameCode: true, itemGroupName: true } },
                },
            }),
            subGroupConditions.length
                ? prisma.MST_INV_Item_Sub_Group.findMany({
                    where: { deleted: false, OR: subGroupConditions },
                    select: { id: true, itemSubGroupName: true, itemSubGroupCode: true },
                })
                : Promise.resolve([]),
            prisma.MST_GBL_Stock_Status.findMany({
                where: { deleted: false },
                select: { id: true, status: true, code: true },
            }),
            prisma.MST_GBL_Inventory_Status.findMany({
                where: { deleted: false },
                select: { id: true, status: true, code: true, nameCode: true },
            }),
        ]);

        // Build Fast In-Memory Lookup Maps
        const itemMap = new Map();
        for (const item of items) {
            if (item.itemCode) itemMap.set(item.itemCode.toLowerCase(), item);
            if (item.itemName) itemMap.set(item.itemName.toLowerCase(), item);
            if (item.nameCode) itemMap.set(item.nameCode.toLowerCase(), item);
        }

        const subGroupMap = new Map();
        for (const sg of subGroups) {
            if (sg.itemSubGroupName) subGroupMap.set(sg.itemSubGroupName.toLowerCase(), sg);
            if (sg.itemSubGroupCode) subGroupMap.set(sg.itemSubGroupCode.toLowerCase(), sg);
        }

        const defaultStockStatus = stockStatuses.find(
            (s) => s.status?.toLowerCase() === "available" || s.code?.toLowerCase() === "available" || s.code?.toLowerCase() === "avl"
        ) || stockStatuses[0];

        const stockStatusMap = new Map();
        for (const st of stockStatuses) {
            if (st.id) stockStatusMap.set(st.id.toLowerCase(), st);
            if (st.status) stockStatusMap.set(st.status.toLowerCase(), st);
            if (st.code) stockStatusMap.set(st.code.toLowerCase(), st);
        }

        const defaultInventoryStatus = inventoryStatuses.find(
            (s) => s.status?.toLowerCase() === "new" || s.code?.toLowerCase() === "new"
        ) || inventoryStatuses[0];

        const inventoryStatusMap = new Map();
        for (const inv of inventoryStatuses) {
            if (inv.id) inventoryStatusMap.set(inv.id.toLowerCase(), inv);
            if (inv.status) inventoryStatusMap.set(inv.status.toLowerCase(), inv);
            if (inv.code) inventoryStatusMap.set(inv.code.toLowerCase(), inv);
            if (inv.nameCode) inventoryStatusMap.set(inv.nameCode.toLowerCase(), inv);
        }

        // 7. Normalize Lines In-Memory
        const normalizedLines = [];
        for (let index = 0; index < rawLines.length; index++) {
            const row = rawLines[index];
            const itemLookup = String(row.item || row.itemCode || row.itemName || "").trim();
            if (!itemLookup) {
                throw AppError.badRequest(`Item is required in line ${index + 1}.`);
            }

            const item = itemMap.get(itemLookup.toLowerCase());
            if (!item) {
                throw AppError.notFound(`Item '${itemLookup}' not found.`);
            }

            // Infer header itemGroupId if not explicitly passed
            if (!itemGroupId && item.itemGroupId) {
                itemGroupId = item.itemGroupId;
            }

            // Resolve SubGroup
            let itemSubGroupId = row.itemSubGroupId || item.itemSubGroupId || item.itemSubGroup?.id;
            if (!itemSubGroupId && (row.itemSubGroup || row.itemSubGroupName || row.itemSubGroupCode)) {
                const sgLookup = String(row.itemSubGroup || row.itemSubGroupName || row.itemSubGroupCode).trim();
                const matchedSg = subGroupMap.get(sgLookup.toLowerCase());
                if (matchedSg) itemSubGroupId = matchedSg.id;
            }
            if (!itemSubGroupId) {
                throw AppError.badRequest(`Item SubGroup could not be resolved for line ${index + 1}.`);
            }

            // Resolve Quantity
            const requestedQty = Number(row.requestedQty ?? row.qty ?? row.quantity);
            if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
                throw AppError.badRequest(`Valid requestedQty (> 0) is required in line ${index + 1}.`);
            }

            // Resolve Stock Status (default: Available)
            let stockStatus = defaultStockStatus;
            const rowStockLookup = String(row.stockStatus || row.stockStatusName || row.stockStatusCode || "").trim();
            if (rowStockLookup) {
                stockStatus = stockStatusMap.get(rowStockLookup.toLowerCase()) || stockStatus;
            }

            // Resolve Inventory Status (default: New)
            let inventoryStatus = defaultInventoryStatus;
            const rowInvLookup = String(row.inventoryStatus || row.inventoryStatusName || row.invStatus || row.invStatusName || row.invStatusCode || "").trim();
            if (rowInvLookup) {
                inventoryStatus = inventoryStatusMap.get(rowInvLookup.toLowerCase()) || inventoryStatus;
            }

            // Resolve Serials (for serialized items)
            let serialNo = [];
            if (Array.isArray(row.serialNo)) {
                serialNo = row.serialNo.map((s) => String(s).trim()).filter(Boolean);
            } else if (typeof row.serialNo === "string" && row.serialNo.trim()) {
                serialNo = [row.serialNo.trim()];
            }

            if (serialNo.length > 0 && serialNo.length !== requestedQty) {
                throw AppError.badRequest(
                    `Serial count (${serialNo.length}) must match requestedQty (${requestedQty}) for item '${item.itemName || item.itemCode}' in line ${index + 1}.`
                );
            }

            normalizedLines.push({
                itemId: item.id,
                itemSubGroupId,
                requestedQty,
                availableQty: requestedQty,
                uom: row.uom || item.uom || "UNIT",
                stockStatusId: stockStatus.id,
                inventoryStatusId: inventoryStatus ? inventoryStatus.id : null,
                remarks: row.remarks || null,
                serialNo,
            });
        }

        if (!itemGroupId) {
            throw AppError.badRequest("Item group could not be determined. Please specify 'itemGroup'.");
        }
        body.itemGroupId = itemGroupId;

        // 8. Header Fields Normalization
        body.stockTransferDate = body.stockTransferDate ? new Date(body.stockTransferDate) : new Date();
        body.submit = body.submit !== undefined ? Boolean(body.submit) : true;
        body.autoDispatchReceive = Boolean(body.autoDispatchReceive);
        body.reason = body.reason || null;
        body.remarks = body.remarks || null;

        // 9. Clean up Transient Fields
        const TRANSIENT_FIELDS = [
            "fromLocation", "fromBranch", "fromBranchCode", "fromBranchName",
            "toLocation", "toBranch", "toBranchCode", "toBranchName",
            "fromStore", "fromStoreName", "fromStoreCode",
            "toStore", "toStoreName", "toStoreCode",
            "itemGroup", "itemGroupName", "itemGroupCode",
            "items",
        ];
        for (const key of TRANSIENT_FIELDS) {
            delete body[key];
        }

        body.lines = normalizedLines;

        // 10. Delegate to Core internalStockTransferService
        return await internalStockTransferService.addAndSubmitISTN(body, user);

    } catch (err) {
        throw commonErrorHandler(err, "ISTN", "addISTN");
    }
};

standardService.addVendor = async (body, documentsMeta = [], files = []) => {
    try {
        const clientId = body.clientId;
        const companyId = body.companyId;
        const clientWhere = clientId ? { clientId } : {};

        // 1. Validate & Normalize Vendor Name
        const name = String(body.name || "").trim();
        if (!name) {
            throw AppError.badRequest("Vendor Name is required.");
        }
        body.name = name;

        // 2. Validate & Normalize PAN No
        const panNo = String(body.panNo || "").trim().toUpperCase();
        if (!panNo) {
            throw AppError.badRequest("PAN No is required.");
        }
        body.panNo = panNo;

        // 3. Normalize Basic Fields
        if (body.email) body.email = String(body.email).trim().toLowerCase();
        if (body.mobile) body.mobile = String(body.mobile).trim();
        if (body.contactPerson) body.contactPerson = String(body.contactPerson).trim();
        if (body.address1) body.address1 = String(body.address1).trim();
        if (body.address2) body.address2 = String(body.address2).trim();
        if (body.panHolderName) body.panHolderName = String(body.panHolderName).trim();
        if (body.tanNo) body.tanNo = String(body.tanNo).trim().toUpperCase();
        if (body.teamPassword) body.teamPassword = String(body.teamPassword).trim();
        if (body.tdsCategory) body.tdsCategory = String(body.tdsCategory).trim();

        // 4. Code & Auto Code Generation
        const manualCode = body.code || body.vendorCode;
        if (manualCode && String(manualCode).trim()) {
            body.code = String(manualCode).trim();
            body.autoCodeGenerated = false;
        } else {
            body.autoCodeGenerated = true;
        }

        // 5. Check Duplicates (Name, Code if manual, PAN)
        const duplicateConditions = [
            { name: { equals: name, mode: "insensitive" } },
            { panNo: { equals: body.panNo, mode: "insensitive" } },
        ];
        if (body.code && !body.autoCodeGenerated) {
            duplicateConditions.push({ code: { equals: body.code, mode: "insensitive" } });
        }

        const existingVendor = await prisma.MST_ACT_Vendor.findFirst({
            where: {
                ...clientWhere,
                ...(companyId ? { companyId } : {}),
                deleted: false,
                OR: duplicateConditions,
            },
            select: { id: true, name: true, code: true, panNo: true },
        });

        if (existingVendor) {
            if (existingVendor.name?.toLowerCase() === name.toLowerCase()) {
                throw AppError.badRequest(`Vendor '${name}' already exists.`);
            }
            if (body.code && !body.autoCodeGenerated && existingVendor.code?.toLowerCase() === body.code.toLowerCase()) {
                throw AppError.badRequest(`Vendor code '${body.code}' already exists.`);
            }
            if (existingVendor.panNo?.toUpperCase() === body.panNo.toUpperCase()) {
                throw AppError.badRequest(`Vendor with PAN '${body.panNo}' already exists.`);
            }
        }

        // 6. Extract Lookup Strings
        const countryLookup = String(body.country || body.countryName || body.countryCode || "").trim();
        const stateLookup = String(body.state || body.stateName || body.stateCode || "").trim();
        const cityLookup = String(body.city || body.cityName || "").trim();
        const postalCodeLookup = String(body.postalCode || body.pincode || "").trim();
        const vendorRatingLookup = String(body.vendorRating || body.rating || "").trim();
        const paymentTermLookup = String(body.paymentTerm || body.paymentTermName || body.paymentTermCode || "").trim();
        const accountLedgerLookup = String(body.accountLedger || body.accountLedgerName || body.accountName || "").trim();
        const branchLookup = String(body.branch || body.branchName || body.branchCode || "").trim();
        const roleLookup = String(body.role || body.roleName || "").trim();

        // 7. Parallel Master & Geo Lookups
        const [
            countryRecord,
            stateRecord,
            postalCodeRecord,
            vendorRatingRecord,
            paymentTermRecord,
            accountLedgerRecord,
            branchRecord,
            roleRecord,
        ] = await Promise.all([
            countryLookup ? resolveCountry(prisma, countryLookup) : null,
            stateLookup ? resolveState(prisma, stateLookup) : null,
            postalCodeLookup ? resolvePostalCode(prisma, postalCodeLookup) : null,
            vendorRatingLookup ? resolveGeneralCode(prisma, "VendorRating", vendorRatingLookup) : null,
            paymentTermLookup ? prisma.MST_CC_PaymentTerm.findFirst({
                where: {
                    deleted: false,
                    name: { equals: paymentTermLookup, mode: "insensitive" },
                    ...clientWhere,
                    ...(companyId ? { companyId } : {}),
                },
            }) : null,
            accountLedgerLookup ? prisma.MST_ACT_AccountMaster.findFirst({
                where: {
                    deleted: false,
                    OR: [
                        { accountLedgerName: { equals: accountLedgerLookup, mode: "insensitive" } },
                        { accountName: { equals: accountLedgerLookup, mode: "insensitive" } },
                    ],
                    ...clientWhere,
                    ...(companyId ? { companyId } : {}),
                },
            }) : null,
            branchLookup ? resolveBranch(prisma, branchLookup, clientId, companyId) : null,
            roleLookup ? prisma.MST_GBL_Role.findFirst({
                where: {
                    deleted: false,
                    roleName: { equals: roleLookup, mode: "insensitive" },
                    ...clientWhere,
                },
            }) : null,
        ]);

        if (countryLookup && !countryRecord) throw AppError.notFound(`Country '${countryLookup}' not found.`);
        if (stateLookup && !stateRecord) throw AppError.notFound(`State '${stateLookup}' not found.`);
        if (postalCodeLookup && !postalCodeRecord) throw AppError.notFound(`Postal Code '${postalCodeLookup}' not found.`);
        if (vendorRatingLookup && !vendorRatingRecord) throw AppError.notFound(`Vendor Rating '${vendorRatingLookup}' not found.`);
        if (paymentTermLookup && !paymentTermRecord) throw AppError.notFound(`Payment Term '${paymentTermLookup}' not found.`);
        if (accountLedgerLookup && !accountLedgerRecord) throw AppError.notFound(`Account Ledger '${accountLedgerLookup}' not found.`);
        if (branchLookup && !branchRecord) throw AppError.notFound(`Branch '${branchLookup}' not found.`);
        if (roleLookup && !roleRecord) throw AppError.notFound(`Role '${roleLookup}' not found.`);

        if (countryRecord) body.countryId = countryRecord.id;
        if (stateRecord) body.stateId = stateRecord.id;
        if (postalCodeRecord) body.postalCodeId = postalCodeRecord.id;
        if (vendorRatingRecord) body.vendorRatingId = vendorRatingRecord.id;
        if (paymentTermRecord) body.paymentTermId = paymentTermRecord.id;
        if (accountLedgerRecord) body.accountId = accountLedgerRecord.id;
        if (branchRecord) body.branchId = branchRecord.id;
        if (roleRecord) body.roleId = roleRecord.id;

        // 8. Resolve City (depends on stateId if available)
        if (cityLookup) {
            const city = await resolveCity(prisma, cityLookup, body.stateId, `City '${cityLookup}' not found.`);
            body.cityId = city.id;
            if (!body.stateId && city.stateId) body.stateId = city.stateId;
        }

        // 9. Resolve Vendor Types (convert to array of typeId strings)
        let rawVendorTypes = body.vendorTypes;
        if (typeof rawVendorTypes === "string") {
            rawVendorTypes = rawVendorTypes.split(",").map((s) => s.trim()).filter(Boolean);
        }
        if (Array.isArray(rawVendorTypes) && rawVendorTypes.length > 0) {
            const resolvedTypeIds = [];
            for (const item of rawVendorTypes) {
                const val = typeof item === "object" ? (item.typeId || item.id || item.codeValue || item.name) : item;
                const strVal = String(val || "").trim();
                if (!strVal) continue;

                const codeRec = await prisma.MST_GBL_GeneralCode.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { id: strVal },
                            { codeValue: { equals: strVal, mode: "insensitive" }, codeType: "VendorType" },
                            { codeValue: { equals: strVal, mode: "insensitive" } },
                        ],
                    },
                    select: { id: true },
                });
                if (!codeRec) {
                    throw AppError.notFound(`Vendor Type '${strVal}' not found.`);
                }
                resolvedTypeIds.push(codeRec.id);
            }
            body.vendorTypes = [...new Set(resolvedTypeIds)];
        } else {
            body.vendorTypes = [];
        }

        // 10. Resolve Associated Branches (convert to array of branchId strings)
        let rawAssociated = body.associatedBranches || body.associatedBranch;
        if (typeof rawAssociated === "string") {
            rawAssociated = rawAssociated.split(",").map((s) => s.trim()).filter(Boolean);
        }
        if (Array.isArray(rawAssociated) && rawAssociated.length > 0) {
            const resolvedBranchIds = [];
            for (const item of rawAssociated) {
                const val = typeof item === "object" ? (item.branchId || item.id || item.branchName || item.branchCode) : item;
                const strVal = String(val || "").trim();
                if (!strVal) continue;

                const brRec = await prisma.MST_ADM_Branch.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { id: strVal },
                            { branchName: { equals: strVal, mode: "insensitive" } },
                            { branchCode: { equals: strVal, mode: "insensitive" } },
                            { nameCode: { equals: strVal, mode: "insensitive" } },
                        ],
                        ...clientWhere,
                        ...(companyId ? { companyId } : {}),
                    },
                    select: { id: true },
                });
                if (!brRec) {
                    throw AppError.notFound(`Associated Branch '${strVal}' not found.`);
                }
                resolvedBranchIds.push(brRec.id);
            }
            body.associatedBranches = [...new Set(resolvedBranchIds)];
            delete body.associatedBranch;
        }

        // 11. Normalize Bank Details
        if (Array.isArray(body.bankDetails) && body.bankDetails.length > 0) {
            const normalizedBankDetails = [];
            for (const bank of body.bankDetails) {
                let bankNameId = bank.bankNameId;
                const bankNameLookup = String(bank.bankName || bank.bank || "").trim();
                if (!bankNameId && bankNameLookup) {
                    const bankRec = await prisma.MST_GBL_GeneralCode.findFirst({
                        where: {
                            deleted: false,
                            OR: [
                                { id: bankNameLookup },
                                { codeValue: { equals: bankNameLookup, mode: "insensitive" }, codeType: "BankName" },
                                { codeValue: { equals: bankNameLookup, mode: "insensitive" } },
                            ],
                        },
                        select: { id: true },
                    });
                    if (!bankRec) {
                        throw AppError.notFound(`Bank '${bankNameLookup}' not found.`);
                    }
                    bankNameId = bankRec.id;
                }
                if (!bankNameId) {
                    throw AppError.badRequest("bankName / bankNameId is required for bank details.");
                }
                normalizedBankDetails.push({
                    bankNameId,
                    accountNumber: String(bank.accountNumber || "").trim(),
                    ifscCode: String(bank.ifscCode || "").trim().toUpperCase(),
                    branchName: String(bank.branchName || "").trim(),
                });
            }
            body.bankDetails = normalizedBankDetails;
        }

        // 12. Normalize Vendor Branches
        if (Array.isArray(body.vendorBranches) && body.vendorBranches.length > 0) {
            const normalizedBranches = [];
            for (const vb of body.vendorBranches) {
                let countryId = vb.countryId;
                const vbCountry = String(vb.country || vb.countryName || "").trim();
                if (!countryId && vbCountry) {
                    const cRec = await resolveCountry(prisma, vbCountry);
                    if (cRec) countryId = cRec.id;
                }
                let stateId = vb.stateId;
                const vbState = String(vb.state || vb.stateName || "").trim();
                if (!stateId && vbState) {
                    const sRec = await resolveState(prisma, vbState);
                    if (sRec) stateId = sRec.id;
                }
                normalizedBranches.push({
                    branchName: String(vb.branchName || "").trim(),
                    address: vb.address ? String(vb.address).trim() : null,
                    contactPerson: vb.contactPerson ? String(vb.contactPerson).trim() : null,
                    email: vb.email ? String(vb.email).trim().toLowerCase() : null,
                    mobile: vb.mobile ? String(vb.mobile).trim() : null,
                    countryId: countryId || null,
                    stateId: stateId || null,
                    gstNo: String(vb.gstNo || "").trim().toUpperCase(),
                    gstVerified: Boolean(vb.gstVerified),
                });
            }
            body.vendorBranches = normalizedBranches;
        }

        // 13. Normalize Numbers & Booleans
        if (body.panVerified !== undefined) body.panVerified = Boolean(body.panVerified);
        if (body.tdsApplicable !== undefined) body.tdsApplicable = Boolean(body.tdsApplicable);
        if (body.aadharPanLinked !== undefined) body.aadharPanLinked = Boolean(body.aadharPanLinked);
        if (body.tdsStatus !== undefined) body.tdsStatus = Boolean(body.tdsStatus);
        if (body.tdsExempted !== undefined) body.tdsExempted = Boolean(body.tdsExempted);
        if (body.submit !== undefined) body.submit = Boolean(body.submit);
        if (body.numberOfVehicles !== undefined && body.numberOfVehicles !== null && body.numberOfVehicles !== "") {
            body.numberOfVehicles = parseInt(body.numberOfVehicles, 10);
        }
        if (body.tdsRate !== undefined && body.tdsRate !== null && body.tdsRate !== "") {
            body.tdsRate = parseFloat(body.tdsRate);
        }

        // 14. Handle Document Uploads
        if (files && files.length > 0) {
            const renamedFiles = files.map((file, index) => {
                const meta = documentsMeta[index];
                const uniqueId = meta?.uniqueId || `vendor_${Date.now()}_${index}`;
                return { ...file, originalname: `${uniqueId}_${file.originalname}` };
            });
            const documentData = await commonUtility.uploadDocuments(documentsMeta, renamedFiles, body, "Vendor");
            if (documentData?.attachments?.create) {
                body.documents = { create: documentData.attachments.create };
            }
        }

        // 15. Delete Transient Lookup Fields
        const TRANSIENT_FIELDS = [
            "country", "countryName", "countryCode",
            "state", "stateName", "stateCode",
            "city", "cityName",
            "postalCode", "pincode",
            "vendorRating", "rating",
            "paymentTerm", "paymentTermName", "paymentTermCode",
            "accountLedger", "accountLedgerName", "accountName",
            "branch", "branchName", "branchCode",
            "role", "roleName",
            "vendorCode", "documentsMeta",
        ];
        for (const field of TRANSIENT_FIELDS) {
            delete body[field];
        }

        // 16. Delegate to vendorService.addVendor for transactional creation & linked user
        return await vendorService.addVendor(body, documentsMeta, files);

    } catch (err) {
        throw commonErrorHandler(err, "Vendor", "addVendor");
    }
};

module.exports = standardService;

