const router = require('express').Router();
const { requestHandler } = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");
const AppError = require('../../../../shared/errors/AppError');
const prisma = require("../../../../shared/prisma/prisma");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const commonUtility = require("../../../../shared/helpers/commonUtility");
const {
    assertHubInventoryState,
    buildHubMovementNumber,
    getInventoryForMovement,
    getPurposeDocumentState,
    hasAllPackagesScannedForPurpose,
    recordHubInventoryMovement,
    summarizeInventory,
    trackInventoryPackages,
} = require("../hubMovement.helpers");

const {
    fetchAllData,
} = require("../../../../shared/helpers/masterCreator")({ table: 'HUB_INV_CN_FC_Header' });

const mapInventoryToConsolidationItem = (cnInv) => {
    const { scan, damage, scannedPackages, damagedPackages } = getPurposeDocumentState(cnInv, 'consolidation');

    return {
        gcId: cnInv.gcId,
        gcNumber: cnInv.gc?.gcNumber || cnInv.docNumber,
        docType: cnInv.docType,
        docNumber: cnInv.docNumber,
        branchId: cnInv.branchId,
        nextLocationId: cnInv.nextLocationId,
        nextLocationName: cnInv.nextLocation?.branchName || null,
        nextLocationCode: cnInv.nextLocation?.branchCode || null,
        status: cnInv.status,
        totalPackages: cnInv.transactions?.length || 0,
        totalWeight: cnInv.transactions?.reduce((sum, item) => sum + Number(item.weight || 0), 0) || 0,
        totalVolume: cnInv.transactions?.reduce((sum, item) => sum + Number(item.volume || 0), 0) || 0,
        customerName: cnInv.gc?.customerName || null,
        consignorName: cnInv.gc?.consignorName || null,
        consigneeName: cnInv.gc?.consigneeName || null,
        scan,
        damage,
        details: (cnInv.gc?.shipmentDetails || []).map((detail) => ({
            id: detail.id,
            ghuid: detail.ghuid,
            ghuCode: detail.ghuCode,
            ghuName: detail.ghuName,
            ghuDescription: detail.ghuDescription,
            ghuSrNo: detail.ghuSrNo,
            quantity: detail.quantity,
            weight: detail.weight,
            totalWeight: detail.totalWeight,
            totalVolume: detail.totalVolume,
            scan: detail.ghuSrNo ? scannedPackages.has(detail.ghuSrNo) : false,
            damage: detail.ghuSrNo ? damagedPackages.has(detail.ghuSrNo) : false,
        })),
    };
};

const resolveConsolidationInventory = async (tx, clientId, row = {}) => {
    const rawInputType = String(row?.inputType || '').toUpperCase();
    const isPackageLikeInput = ['GHU', 'PACKAGE'].includes(rawInputType);

    if (isPackageLikeInput) {
        const packageRow = await tx.HUB_INV_CN_Detail.findFirst({
            where: {
                packageNumber: row.docNumber,
                hub_CNInv: {
                    gc: {
                        is: {
                            clientId,
                        }
                    }
                }
            },
            include: {
                hub_CNInv: {
                    include: {
                        gc: {
                            select: {
                                id: true,
                                bookingId: true,
                                clientId: true,
                                companyId: true,
                            }
                        },
                        transactions: true,
                        movementTransactions: {
                            select: {
                                id: true,
                                movementType: true,
                                action: true,
                                packageNumber: true,
                                hubCNInvDetailId: true,
                            }
                        }
                    }
                }
            }
        });

        if (!packageRow?.hub_CNInv) {
            throw AppError.notFound(`${rawInputType || 'Package'} Document not found for ${row.docNumber}.`);
        }

        return {
            cnInv: packageRow.hub_CNInv,
            packageRow,
        };
    }

    return {
        cnInv: await getInventoryForMovement(tx, {
            docNumber: row.docNumber,
            clientId,
        }),
        packageRow: null,
    };
};

const getFcDetails = async (req) => {
    const clientId = req.user.clientId;
    const id = req.params?.id || req.body?.id || null;
    const fcNumber = req.body?.fcNumber || null;

    if (!id && !fcNumber) {
        throw AppError.badRequest('FC id or fcNumber is required.');
    }

    const fcHeader = await prisma.HUB_INV_CN_FC_Header.findFirst({
        where: {
            ...(id ? { id } : { fcNumber }),
            clientId,
        },
        include: {
            details: true,
        }
    });

    if (!fcHeader) {
        throw AppError.notFound('FC details not found.');
    }

    const consolidatedDocuments = await prisma.HUB_INV_CN_Header.findMany({
        where: {
            gc: {
                is: {
                    clientId,
                }
            },
            OR: [
                {
                    receiveByDocType: 'FC',
                    receiveByDocNumber: fcHeader.fcNumber,
                },
                {
                    movementTransactions: {
                        some: {
                            fcId: fcHeader.id,
                        }
                    }
                }
            ],
        },
        include: {
            gc: {
                select: {
                    id: true,
                    gcNumber: true,
                    shipmentDetails: {
                        select: {
                            id: true,
                            ghuName: true,
                            ghuCode: true,
                            ghuSrNo: true,
                        }
                    }
                }
            },
            transactions: {
                select: {
                    id: true,
                    packageNumber: true,
                    damage: true,
                },
                orderBy: { packageNumber: 'asc' },
            },
            movementTransactions: {
                where: {
                    OR: [
                        {
                            fcId: fcHeader.id,
                            action: { in: ['hub-freight-consolidate', 'hub-freight-deconsolidate'] },
                        },
                        {
                            movementType: 'deconsolidation',
                            action: { in: ['scan-package-deconsolidation', 'scan-cn-deconsolidation'] },
                        },
                        {
                            movementType: 'deconsolidation',
                            action: { in: ['damage-package-deconsolidation', 'damage-cn-deconsolidation'] },
                        }
                    ],
                },
                select: {
                    id: true,
                    action: true,
                    packageNumber: true,
                    docNumber: true,
                    damaged: true,
                    eventDate: true,
                },
                orderBy: { eventDate: 'desc' },
            },
        }
    });

    const branchIds = [...new Set(
        (fcHeader.details || [])
            .flatMap((item) => [item.origin, item.destination])
            .filter(Boolean)
    )];

    const branches = branchIds.length
        ? await prisma.MST_ADM_Branch.findMany({
            where: {
                id: { in: branchIds },
            },
            select: {
                id: true,
                branchName: true,
                branchCode: true,
            }
        })
        : [];

    const branchMap = new Map(branches.map((item) => [item.id, item]));

    const deconsolidationSession = await prisma.HUB_INV_Scan_Session_Header.findFirst({
        where: {
            fcId: fcHeader.id,
            movementType: 'deconsolidation',
            clientId,
        },
        include: {
            details: {
                where: { isRemoved: false },
                orderBy: { scannedAt: 'desc' },
            }
        },
        orderBy: [
            { status: 'asc' },
            { createdAt: 'desc' },
        ]
    });

    const getDetailNumber = (row) => row?.ghuNumber || row?.inputNumber || null;
    const normalizeScanKey = (value) => String(value || '').trim().toUpperCase();

    const scanStateMap = new Map();
    for (const item of (deconsolidationSession?.details || [])) {
        const scanKey = normalizeScanKey(item?.scanValue);
        if (!scanKey || scanStateMap.has(scanKey)) continue;
        scanStateMap.set(scanKey, {
            scan: item.status === 'scanned',
            damage: Boolean(item.damaged),
        });
    }

    const findDetailMeta = (row) => {
        const normalizedInputType = String(row?.inputType || '').toUpperCase();
        const detailNumber = getDetailNumber(row);

        if (['GHU', 'PACKAGE'].includes(normalizedInputType)) {
            for (const cnInv of consolidatedDocuments) {
                const packageRow = (cnInv.transactions || []).find((item) => item.packageNumber === detailNumber);
                if (!packageRow) continue;

                const shipmentDetail = (cnInv.gc?.shipmentDetails || []).find((item) => item.ghuSrNo === detailNumber)
                    || (cnInv.gc?.shipmentDetails || []).find((item) => item.ghuCode === detailNumber);

                return {
                    cnNumber: cnInv.docNumber,
                    ghuName: shipmentDetail?.ghuName || null,
                };
            }

            return {
                cnNumber: null,
                ghuName: null,
            };
        }

        const cnInv = consolidatedDocuments.find((item) => item.docNumber === detailNumber);
        return {
            cnNumber: cnInv?.docNumber || detailNumber || null,
            ghuName: null,
        };
    };

    const getMovementScanState = (row) => {
        const normalizedInputType = String(row?.inputType || '').toUpperCase();
        const detailNumber = getDetailNumber(row);

        if (['GHU', 'PACKAGE'].includes(normalizedInputType)) {
            for (const cnInv of consolidatedDocuments) {
                const packageMovements = (cnInv.movementTransactions || []).filter((item) => item.packageNumber === detailNumber);
                if (!packageMovements.length) continue;

                const scanMovement = packageMovements.find((item) => item.action === 'scan-package-deconsolidation');
                const damageMovement = packageMovements.find((item) => item.action === 'damage-package-deconsolidation');

                return {
                    scan: Boolean(scanMovement),
                    damage: Boolean(damageMovement?.damaged),
                };
            }
        }

        const cnMovements = consolidatedDocuments
            .flatMap((item) => item.movementTransactions || [])
            .filter((item) => item.docNumber === detailNumber);

        if (cnMovements.length) {
            const scanMovement = cnMovements.find((item) => item.action === 'scan-cn-deconsolidation');
            const damageMovement = cnMovements.find((item) => item.action === 'damage-cn-deconsolidation');
            return {
                scan: Boolean(scanMovement),
                damage: Boolean(damageMovement?.damaged),
            };
        }

        return null;
    };

    const mappedDetails = (fcHeader.details || []).map((item) => {
        const meta = findDetailMeta(item);
        const detailNumber = getDetailNumber(item);
        const scanState = scanStateMap.get(normalizeScanKey(detailNumber)) || getMovementScanState(item);

        return {
            ...item,
            ghuNumber: detailNumber,
            cnNumber: meta.cnNumber,
            ghuName: meta.ghuName,
            origin: branchMap.get(item.origin)?.branchName || item.origin,
            destination: branchMap.get(item.destination)?.branchName || item.destination,
            originCode: branchMap.get(item.origin)?.branchCode || null,
            destinationCode: branchMap.get(item.destination)?.branchCode || null,
            scan: scanState?.scan || false,
            damage: scanState?.damage || false,
        };
    });

    return {
        status: 'success',
        data: {
            ...fcHeader,
            details: mappedDetails,
        },
    };
};

/**
 * @swagger
 * components:
 *   schemas:
 *     HubFreightConsolidateDetail:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         fcId:
 *           type: string
 *           format: uuid
 *         inputType:
 *           type: string
 *         ghuNumber:
 *           type: string
 *         weight:
 *           type: number
 *           format: float
 *         volume:
 *           type: number
 *           format: float
 *         origin:
 *           type: string
 *         destination:
 *           type: string
 *
 *     HubFreightConsolidate:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         fcNumber:
 *           type: string
 *         branchId:
 *           type: string
 *           format: uuid
 *         destnation:
 *           type: string
 *           format: uuid
 *         outputGHUType:
 *           type: string
 *         outputGHUNumber:
 *           type: string
 *         fcDate:
 *           type: string
 *           format: date-time
 *         totalWeight:
 *           type: number
 *           format: float
 *         totalVolume:
 *           type: number
 *           format: float
 *         clientId:
 *           type: integer
 *         createdByRole:
 *           type: string
 *         createdById:
 *           type: string
 *         createdBy:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updateAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         updateBy:
 *           type: string
 *           nullable: true
 *         details:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/HubFreightConsolidateDetail'
 *
 *     HubFreightConsolidateCreate:
 *       type: object
 *       required:
 *         - branchId
 *         - destination
 *         - details
 *       properties:
 *         branchId:
 *           type: string
 *           format: uuid
 *         fcDate:
 *           type: string
 *           format: date-time
 *         fcNumber:
 *           type: string
 *           description: Optional. Auto-generated when omitted.
 *         outputGHUType:
 *           type: string
 *           example: FC
 *         outputGHUNumber:
 *           type: string
 *           description: Optional. Defaults to fcNumber.
 *         destination:
 *           type: string
 *           format: uuid
 *           description: Must match selected CN nextLocationId for all rows.
 *         details:
 *           type: array
 *           items:
 *             type: object
 *             required:
 *               - docNumber
 *             properties:
 *               docNumber:
 *                 type: string
 *               inputType:
 *                 type: string
 *               weight:
 *                 type: number
 *                 format: float
 *               volume:
 *                 type: number
 *                 format: float
 *               origin:
 *                 type: string
 *               destination:
 *                 type: string
 *
 *     HubFreightConsolidateBranchGcRequest:
 *       type: object
 *       required:
 *         - branchId
 *       properties:
 *         branchId:
 *           type: string
 *           format: uuid
 *         nextLocationId:
 *           type: string
 *           format: uuid
 *           description: Optional single next location filter. Kept for backward compatibility.
 *         nextLocationIds:
 *           type: array
 *           description: Optional multiple next location filter. When omitted, all branch records are returned.
 *           items:
 *             type: string
 *             format: uuid
 *
 *     HubFreightConsolidateBranchGcItem:
 *       type: object
 *       properties:
 *         gcId:
 *           type: string
 *           format: uuid
 *         gcNumber:
 *           type: string
 *         docType:
 *           type: string
 *         docNumber:
 *           type: string
 *         branchId:
 *           type: string
 *           format: uuid
 *         nextLocationId:
 *           type: string
 *           format: uuid
 *         nextLocationName:
 *           type: string
 *           nullable: true
 *         nextLocationCode:
 *           type: string
 *           nullable: true
 *         status:
 *           type: string
 *         totalPackages:
 *           type: integer
 *         totalWeight:
 *           type: number
 *           format: float
 *         totalVolume:
 *           type: number
 *           format: float
 *         customerName:
 *           type: string
 *           nullable: true
 *         consignorName:
 *           type: string
 *           nullable: true
 *         consigneeName:
 *           type: string
 *           nullable: true
 *         scan:
 *           type: boolean
 *           description: True only when all GHU/package rows are scanned for consolidation.
 *         damage:
 *           type: boolean
 *         details:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *               ghuid:
 *                 type: string
 *                 format: uuid
 *               ghuCode:
 *                 type: string
 *               ghuName:
 *                 type: string
 *               ghuDescription:
 *                 type: string
 *                 nullable: true
 *               ghuSrNo:
 *                 type: string
 *                 nullable: true
 *               quantity:
 *                 type: integer
 *               weight:
 *                 type: number
 *                 format: float
 *               totalWeight:
 *                 type: number
 *                 format: float
 *                 nullable: true
 *               totalVolume:
 *                 type: number
 *                 format: float
 *                 nullable: true
 *               scan:
 *                 type: boolean
 *                 default: false
 *               damage:
 *                 type: boolean
 *                 default: false
 *
 *     HubFreightDeconsolidate:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         fcNumber:
 *           type: string
 *         branchId:
 *           type: string
 *           format: uuid
 *         docNumbers:
 *           type: array
 *           description: Optional. When omitted, all documents under the FC are deconsolidated.
 *           items:
 *             type: string
 *
 * tags:
 *   - name: HubFreightConsolidate
 *     description: Hub freight consolidation and deconsolidation APIs
 *
 * /hubFreightConsolidate/search-fc:
 *   post:
 *     summary: Search hub freight consolidation records
 *     description: Returns paginated freight consolidation records scoped to the authenticated user's client context.
 *     tags: [HubFreightConsolidate]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     responses:
 *       200:
 *         description: Hub freight consolidation list
 *
 * /hubFreightConsolidate/details-fc/{id}:
 *   post:
 *     summary: Get hub freight consolidation details by ID
 *     description: This endpoint uses POST in the current API design. It also resolves branch labels and deconsolidation scan state for FC detail rows.
 *     tags: [HubFreightConsolidate]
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
 *         description: Hub freight consolidation details
 *
 * /hubFreightConsolidate/branch-gcs:
 *   post:
 *     summary: Get consolidation-eligible branch GCs
 *     description: Returns branch-scoped received CN inventory that is eligible for freight consolidation, including next-location grouping and package-level scan or damage state for consolidation.
 *     tags: [HubFreightConsolidate]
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
 *             $ref: '#/components/schemas/HubFreightConsolidateBranchGcRequest'
 *     responses:
 *       200:
 *         description: Branch and next-location wise GC/GHU list for consolidation
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   type: object
 *                   properties:
 *                     branchId:
 *                       type: string
 *                       format: uuid
 *                     nextLocationId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     availableNextLocations:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                             format: uuid
 *                           branchName:
 *                             type: string
 *                             nullable: true
 *                           branchCode:
 *                             type: string
 *                             nullable: true
 *                     gcs:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/HubFreightConsolidateBranchGcItem'
 *
 * /hubFreightConsolidate/consolidate:
 *   post:
 *     summary: Create a freight consolidation
 *     description: Validates branch, next-location, scan completeness, and consolidation state before creating an FC header, marking selected CN inventory as consolidated, and writing CN and package tracking side effects. Selected CNs must belong to the same branch, have the same next location, and all package or GHU rows must already be scanned.
 *     tags: [HubFreightConsolidate]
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
 *             $ref: '#/components/schemas/HubFreightConsolidateCreate'
 *     responses:
 *       200:
 *         description: Hub freight consolidation created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 message:
 *                   type: string
 *                   example: Hub freight consolidation created successfully.
 *                 data:
 *                   $ref: '#/components/schemas/HubFreightConsolidate'
 * /hubFreightConsolidate/deconsolidate:
 *   post:
 *     summary: Deconsolidate a freight consolidation
 *     description: Validates that FC items are scanned for deconsolidation, returns linked CN inventory from consolidated to received state, updates FC package counts, and writes CN and package tracking side effects.
 *     tags: [HubFreightConsolidate]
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
 *             $ref: '#/components/schemas/HubFreightDeconsolidate'
 *     responses:
 *       200:
 *         description: Hub freight deconsolidation completed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 message:
 *                   type: string
 *                   example: Hub freight deconsolidation completed successfully.
 */

router.all('*', authService.validate);

router.post('/search-fc', (req, res, next) => {
    req.body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
    req.body.clientId = req.user.clientId;
    req.body.sortBy = req.body.sortBy || 'fcDate';
    req.body.sortOrder = req.body.sortOrder || 'desc';
    req.body.filters = {
        ...(req.body.filters || {}),
        remainingPackageCount: { gt: 0 },
    };
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-fc', requestHandler(getFcDetails));

router.post('/details-fc/:id', requestHandler(getFcDetails));

router.post('/branch-gcs', requestHandler(async (req) => {
    const branchId = req.body?.branchId || req.user.branchId;
    const { nextLocationId, nextLocationIds = [] } = req.body || {};

    if (!branchId) {
        throw AppError.badRequest('Branch ID is required.');
    }

    const normalizedNextLocationIds = Array.isArray(nextLocationIds)
        ? [...new Set(nextLocationIds.filter(Boolean))]
        : [];
    const effectiveNextLocationIds = [...new Set([
        ...normalizedNextLocationIds,
        ...(nextLocationId ? [nextLocationId] : []),
    ])];

    const records = await prisma.HUB_INV_CN_Header.findMany({
        where: {
            branchId,
            status: 'received',
            NOT: {
                receiveByDocType: 'FC',
            },
            ...(effectiveNextLocationIds.length ? { nextLocationId: { in: effectiveNextLocationIds } } : {}),
            gc: {
                is: {
                    clientId: req.user.clientId,
                }
            }
        },
        orderBy: {
            receiptDate: 'asc',
        },
        include: {
            nextLocation: {
                select: {
                    id: true,
                    branchName: true,
                    branchCode: true,
                }
            },
            movementTransactions: {
                select: {
                    id: true,
                    movementType: true,
                    action: true,
                    packageNumber: true,
                    hubCNInvDetailId: true,
                }
            },
            transactions: {
                orderBy: {
                    packageNumber: 'asc',
                }
            },
            gc: {
                select: {
                    id: true,
                    gcNumber: true,
                    customerName: true,
                    consignorName: true,
                    consigneeName: true,
                    shipmentDetails: {
                        orderBy: {
                            ghuCode: 'asc',
                        },
                        select: {
                            id: true,
                            ghuid: true,
                            ghuCode: true,
                            ghuName: true,
                            ghuDescription: true,
                            ghuSrNo: true,
                            quantity: true,
                            weight: true,
                            totalWeight: true,
                            totalVolume: true,
                        }
                    }
                }
            }
        }
    });

    const mappedGcs = records
        .map(mapInventoryToConsolidationItem)
        .filter((item) => item.details.length > 0);
    const availableNextLocations = [...new Map(
        records
            .filter((item) => item.nextLocationId)
            .map((item) => [item.nextLocationId, {
                id: item.nextLocationId,
                branchName: item.nextLocation?.branchName || null,
                branchCode: item.nextLocation?.branchCode || null,
            }])
    ).values()];

    return {
        status: 'success',
        data: {
            branchId,
            nextLocationId: nextLocationId || null,
            availableNextLocations,
            gcs: mappedGcs,
        }
    };
}));

router.post('/consolidate', requestHandler(async (req) => {
    try {
        const {
            branchId = req.user.branchId,
            fcDate,
            fcNumber,
            outputGHUType = 'FC',
            outputGHUNumber,
            destination,
            destnation,
            details = [],
        } = req.body;

        if (!branchId) {
            throw AppError.badRequest('Branch ID is required.');
        }

        const result = await prisma.$transaction(async (tx) => {
            const effectiveDetails = details;

            if (!Array.isArray(effectiveDetails) || effectiveDetails.length === 0) {
                throw AppError.badRequest('Consolidation details are required.');
            }

            const uniqueDocNumbers = [...new Set(effectiveDetails.map((item) => item?.docNumber).filter(Boolean))];
            if (uniqueDocNumbers.length !== effectiveDetails.length) {
                throw AppError.badRequest('Duplicate docNumber found in consolidation details.');
            }

            const preparedDetails = [];
            const destinations = new Set();
            let totalWeight = 0;
            let totalVolume = 0;

            for (const row of effectiveDetails) {
                if (!row?.docNumber) {
                    throw AppError.badRequest('docNumber is required in consolidation details.');
                }

                const { cnInv, packageRow } = await resolveConsolidationInventory(tx, req.user.clientId, row);

                assertHubInventoryState(cnInv, {
                    branchId,
                    allowedStatuses: ['received'],
                    forbidConsolidated: true,
                });
                if (!hasAllPackagesScannedForPurpose(cnInv, 'consolidation')) {
                    throw AppError.unprocessable(`All GHU/packages must be scanned before consolidation for ${cnInv.docNumber}.`);
                }

                const summary = summarizeInventory(cnInv);
                const detailWeight = Number(row.weight ?? packageRow?.weight ?? summary.totalWeight ?? 0);
                const detailVolume = Number(row.volume ?? packageRow?.volume ?? summary.totalVolume ?? 0);

                totalWeight += detailWeight;
                totalVolume += detailVolume;
                destinations.add(cnInv.nextLocationId);

                preparedDetails.push({
                    cnInv,
                    detail: {
                        inputType: row.inputType || cnInv.docType || 'GC',
                        ghuNumber: row.docNumber,
                        weight: detailWeight,
                        volume: detailVolume,
                        origin: row.origin || cnInv.branchId,
                        destination: row.destination || cnInv.nextLocationId,
                    }
                });
            }

            const resolvedDestination = destination || destnation || preparedDetails[0]?.detail.destination;
            if (!resolvedDestination) {
                throw AppError.badRequest('Destination is required for freight consolidation.');
            }

            if (destinations.size > 1) {
                throw AppError.unprocessable('All selected CNs must have the same next location for consolidation.');
            }

            if (preparedDetails.some((item) => item.detail.destination !== resolvedDestination)) {
                throw AppError.unprocessable('Destination does not match one or more selected CN next locations.');
            }

            const resolvedFcNumber = fcNumber || buildHubMovementNumber('HFC');
            const resolvedOutputGHUType = outputGHUType;
            const resolvedOutputGHUNumber = outputGHUNumber || resolvedFcNumber;

            const fcHeader = await tx.HUB_INV_CN_FC_Header.create({
                data: {
                    fcNumber: resolvedFcNumber,
                    branchId,
                    destnation: resolvedDestination,
                    outputGHUType: resolvedOutputGHUType,
                    outputGHUNumber: resolvedOutputGHUNumber,
                    fcDate: fcDate ? new Date(fcDate) : new Date(),
                    totalWeight,
                    totalVolume,
                    originalPackageCount: preparedDetails.reduce((sum, item) => sum + Number(item.cnInv.transactions?.length || 0), 0),
                    remainingPackageCount: preparedDetails.reduce((sum, item) => sum + Number(item.cnInv.transactions?.length || 0), 0),
                    deconsolidationStatus: 'open',
                    clientId: req.user.clientId,
                    createdByRole: req.user.role,
                    createdById: req.user.id,
                    createdBy: req.user.name,
                    details: {
                        create: preparedDetails.map((item) => item.detail)
                    }
                },
                include: {
                    details: true
                }
            });

            for (const item of preparedDetails) {
                await tx.HUB_INV_CN_Header.update({
                    where: { id: item.cnInv.id },
                    data: {
                        status: 'consolidated',
                        receiveByDocType: 'FC',
                        receiveByDocNumber: fcHeader.fcNumber,
                    }
                });

                await tx.HUB_INV_CN_Detail.updateMany({
                    where: { hubCNInvId: item.cnInv.id },
                    data: {
                        activityType: 'consolidate',
                        remarks: `Consolidated in ${fcHeader.fcNumber}`,
                    }
                });

                await commonUtility.CNTracking({
                    cnNumber: item.cnInv.docNumber,
                    status: 'Consolidated at Hub',
                    fromBranchId: branchId,
                    toBranchId: item.cnInv.nextLocationId,
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                    remarks: `Consolidated in ${fcHeader.fcNumber}`,
                    gcId: item.cnInv.gcId,
                    bookingId: item.cnInv.gc?.bookingId,
                    clientId: item.cnInv.gc?.clientId,
                    companyId: item.cnInv.gc?.companyId,
                    tx
                });

                await trackInventoryPackages(tx, item.cnInv, {
                    status: 'Consolidated at Hub',
                    fromBranchId: branchId,
                    toBranchId: item.cnInv.nextLocationId,
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                    remarks: `Consolidated in ${fcHeader.fcNumber}`,
                });

                await recordHubInventoryMovement(tx, {
                    cnInv: item.cnInv,
                    movementType: 'consolidation',
                    action: 'hub-freight-consolidate',
                    scanType: item.detail.inputType,
                    sourceLocationId: branchId,
                    targetLocationId: item.cnInv.nextLocationId,
                    statusBefore: item.cnInv.status,
                    statusAfter: 'consolidated',
                    fcId: fcHeader.id,
                    remarks: `Consolidated in ${fcHeader.fcNumber}`,
                    eventDate: fcDate ? new Date(fcDate) : new Date(),
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                });
            }

            return fcHeader;
        });

        return {
            status: 'success',
            message: 'Hub freight consolidation created successfully.',
            data: result,
        };
    } catch (error) {
        throw commonErrorHandler(error, 'HubFreightConsolidate', 'consolidate', 'Hub freight consolidation failed. Please try again.');
    }
}));

router.post('/deconsolidate', requestHandler(async (req) => {
    try {
        const {
            id,
            fcNumber,
            sessionId,
            branchId = req.user.branchId,
        } = req.body;

        if (!id && !fcNumber && !sessionId) {
            throw AppError.badRequest('FC id or fcNumber is required.');
        }

        if (!branchId) {
            throw AppError.badRequest('Branch ID is required.');
        }

        const result = await prisma.$transaction(async (tx) => {
            const session = sessionId
                ? await getHubScanSession(tx, {
                    sessionId,
                    movementType: 'deconsolidation',
                    clientId: req.user.clientId,
                })
                : null;

            const fcHeader = await tx.HUB_INV_CN_FC_Header.findFirst({
                where: {
                    ...(id ? { id } : (fcNumber ? { fcNumber } : { id: session?.fcId })),
                    branchId: branchId || session?.branchId,
                    clientId: req.user.clientId,
                },
                include: {
                    details: true,
                }
            });

            if (!fcHeader) {
                throw AppError.notFound('Freight consolidation record not found.');
            }

            const consolidatedDocuments = await tx.HUB_INV_CN_Header.findMany({
                where: {
                    branchId,
                    receiveByDocType: 'FC',
                    receiveByDocNumber: fcHeader.fcNumber,
                    gc: {
                        is: {
                            clientId: req.user.clientId,
                        }
                    }
                },
                include: {
                    gc: {
                        select: {
                            id: true,
                            bookingId: true,
                            clientId: true,
                            companyId: true,
                        }
                    },
                    transactions: true,
                    movementTransactions: {
                        where: {
                            movementType: 'deconsolidation',
                            action: { in: ['scan-package-deconsolidation', 'scan-cn-deconsolidation'] },
                        },
                        select: {
                            action: true,
                            packageNumber: true,
                            docNumber: true,
                        }
                    }
                },
                orderBy: { docNumber: 'asc' }
            });

            if (!consolidatedDocuments.length) {
                throw AppError.notFound('No consolidated CNs found for this FC.');
            }

            const getDetailNumber = (item) => item?.ghuNumber || item?.inputNumber || null;
            const normalizeKey = (value) => String(value || '').trim().toUpperCase();

            const scannedKeys = new Set(session ? getSessionDocNumbers(session).map(normalizeKey) : []);
            const movementKeys = new Set(
                consolidatedDocuments.flatMap((cnInv) => (cnInv.movementTransactions || []).map((movement) => {
                    if (movement.action === 'scan-package-deconsolidation') {
                        return normalizeKey(movement.packageNumber);
                    }
                    if (movement.action === 'scan-cn-deconsolidation') {
                        return normalizeKey(movement.docNumber);
                    }
                    return '';
                })).filter(Boolean)
            );

            const unscannedItems = (fcHeader.details || []).filter((item) => {
                const detailNumber = normalizeKey(getDetailNumber(item));
                return detailNumber && !scannedKeys.has(detailNumber) && !movementKeys.has(detailNumber);
            });

            if (unscannedItems.length) {
                throw AppError.unprocessable('All FC items must be scanned for deconsolidation before proceeding.');
            }

            const updatedDocs = [];
            let totalDeconsolidatedPackages = 0;

            for (const cnInv of consolidatedDocuments) {
                assertHubInventoryState(cnInv, {
                    branchId,
                    allowedStatuses: ['consolidated'],
                    requireConsolidated: true,
                    consolidatedNumber: fcHeader.fcNumber,
                });

                const updatedHeader = await tx.HUB_INV_CN_Header.update({
                    where: { id: cnInv.id },
                    data: {
                        status: 'received',
                        receiveByDocType: null,
                        receiveByDocNumber: null,
                    }
                });

                await tx.HUB_INV_CN_Detail.updateMany({
                    where: { hubCNInvId: cnInv.id },
                    data: {
                        activityType: 'deconsolidate',
                        remarks: `Deconsolidated from ${fcHeader.fcNumber}`,
                    }
                });

                await commonUtility.CNTracking({
                    cnNumber: cnInv.docNumber,
                    status: 'Deconsolidated at Hub',
                    fromBranchId: branchId,
                    toBranchId: cnInv.nextLocationId,
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                    remarks: `Deconsolidated from ${fcHeader.fcNumber}`,
                    gcId: cnInv.gcId,
                    bookingId: cnInv.gc?.bookingId,
                    clientId: cnInv.gc?.clientId,
                    companyId: cnInv.gc?.companyId,
                    tx
                });

                await trackInventoryPackages(tx, cnInv, {
                    status: 'Deconsolidated at Hub',
                    fromBranchId: branchId,
                    toBranchId: cnInv.nextLocationId,
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                    remarks: `Deconsolidated from ${fcHeader.fcNumber}`,
                });

                await recordHubInventoryMovement(tx, {
                    cnInv,
                    movementType: 'deconsolidation',
                    action: 'hub-freight-deconsolidate',
                    scanType: cnInv.docType,
                    sourceLocationId: branchId,
                    targetLocationId: cnInv.nextLocationId,
                    statusBefore: 'consolidated',
                    statusAfter: 'received',
                    scanSessionId: session?.id || null,
                    fcId: fcHeader.id,
                    remarks: `Deconsolidated from ${fcHeader.fcNumber}`,
                    eventDate: new Date(),
                    createdBy: req.user.name,
                    createdById: req.user.id,
                    createdByRole: req.user.role,
                });

                totalDeconsolidatedPackages += Number(cnInv.transactions?.length || 0);
                updatedDocs.push(updatedHeader);
            }

            const remainingPackageCount = Math.max(Number(fcHeader.remainingPackageCount || fcHeader.originalPackageCount || 0) - totalDeconsolidatedPackages, 0);

            await tx.HUB_INV_CN_FC_Header.update({
                where: { id: fcHeader.id },
                data: {
                    deconsolidatedPackageCount: {
                        increment: totalDeconsolidatedPackages
                    },
                    remainingPackageCount,
                    deconsolidationStatus: remainingPackageCount === 0 ? 'closed' : 'partial',
                    deconsolidatedAt: remainingPackageCount === 0 ? new Date() : fcHeader.deconsolidatedAt,
                    updateAt: new Date(),
                    updateBy: req.user.id,
                }
            });

            return {
                fcHeader,
                documents: updatedDocs,
            };
        });

        return {
            status: 'success',
            message: 'Hub freight deconsolidation completed successfully.',
            data: result,
        };
    } catch (error) {
        throw commonErrorHandler(error, 'HubFreightConsolidate', 'deconsolidate', 'Hub freight deconsolidation failed. Please try again.');
    }
}));

module.exports = router;
