const prisma = require("../../../../shared/prisma/prisma");
const AppError = require("../../../../shared/errors/AppError");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const jobSheetRepository = require("../jobSheet/jobSheet.repository");
const { ACTIVE_MECHANIC_STATUSES, assertCanRemoveMechanic } = require("./jobSheetMechanic.helper");

const workItemService = {};
const INVALID_JOBSHEET_STATUSES = ["Cancelled", "Closed", "Operationally Closed"];

const getSubmittedJobSheetStatusIds = async () => {
    const allowedStatuses = await prisma.MST_GBL_GeneralCode.findMany({
        where: { codeType: "JobSheetStatus", codeValue: { in: ["Submitted"] } },
        select: { id: true },
    });
    if (!allowedStatuses.length) throw AppError.notFound("JobSheet statuses not found");
    return allowedStatuses.map((s) => s.id);
};

const getPendingMechanicStatus = async (tx) => {
    const statusRecord = await jobSheetRepository.findMechanicStatusId(tx);
    if (!statusRecord) throw AppError.notFound("Pending status for mechanic not found");
    return statusRecord;
};

const assertJobSheetNotClosedOrCancelled = (jobSheet, action = "proceed") => {
    const statusCode = jobSheet?.status?.codeValue;
    if (INVALID_JOBSHEET_STATUSES.includes(statusCode)) {
        throw AppError.badRequest(
            `Cannot ${action}. JobSheet (${jobSheet.jobSheetNumber || jobSheet.id}) is already ${statusCode}.`
        );
    }
};

const assertWorkItemNotCompleted = (pm, label = "") => {
    if (pm?.workStatus === "Completed") {
        throw AppError.badRequest(
            `Work item is already completed${label ? ` (${label})` : ""}.`
        );
    }
};

const assertMechanicNotAlreadyAssigned = async (tx, jobSheetId, workItemId, mechanicId, mechanicName = "") => {
    const existing = await tx.FLT_Mechanics_Assigned_To_Jobsheet.findFirst({
        where: {
            jobSheetId,
            workItemId,
            mechanicId,
            status: { codeValue: { in: ACTIVE_MECHANIC_STATUSES } },
        },
        select: { id: true, name: true },
    });
    if (existing) {
        const displayName = mechanicName || existing.name || mechanicId;
        throw AppError.badRequest(
            `Mechanic (${displayName}) is already assigned to this work item.`
        );
    }
};

const assertMechanicsNotAlreadyAssignedBatch = async (tx, assignments, masterMap = new Map()) => {
    if (!assignments || !assignments.length) return;

    const jobSheetIds = [...new Set(assignments.map((a) => a.jobSheetId))];
    const mechanicIds = [...new Set(assignments.map((a) => a.mechanicId))];

    const activeAssignments = await tx.FLT_Mechanics_Assigned_To_Jobsheet.findMany({
        where: {
            jobSheetId: { in: jobSheetIds },
            mechanicId: { in: mechanicIds },
            status: { codeValue: { in: ACTIVE_MECHANIC_STATUSES } },
        },
        select: { jobSheetId: true, workItemId: true, mechanicId: true, name: true },
    });

    const activeMap = new Map(
        activeAssignments.map((a) => [`${a.jobSheetId}|${a.workItemId}|${a.mechanicId}`, a])
    );

    const seenInBatch = new Set();
    for (const item of assignments) {
        const key = `${item.jobSheetId}|${item.workItemId}|${item.mechanicId}`;
        const displayName = item.name || masterMap.get(item.mechanicId)?.name || item.mechanicId;

        if (seenInBatch.has(key)) {
            throw AppError.badRequest(
                `Duplicate mechanic (${displayName}) in request payload for the same work item.`
            );
        }
        seenInBatch.add(key);

        const active = activeMap.get(key);
        if (active) {
            throw AppError.badRequest(
                `Mechanic (${displayName || active.name}) is already assigned to this work item.`
            );
        }
    }
};

workItemService.searchList = async (body) => {
    try {
        const {
            page = 1,
            limit = 50,
            clientId,
            companyId,
            select = {},
            filters = {},
            sortBy = 'itemName',
            sortOrder = 'asc',
            reAssign = false,
        } = body;
        const isReassign = reAssign === true || reAssign === 'true';
        const skip = (Number(page) - 1) * Number(limit);

        const allowedStatusIds = await getSubmittedJobSheetStatusIds();

        const where = {
            isRemoved: false,
            workStatus: { not: "Completed" },
            jobSheet: {
                statusId: { in: allowedStatusIds },
                status: {
                    codeValue: { notIn: INVALID_JOBSHEET_STATUSES },
                },
                ...(clientId ? { clientId } : {}),
                ...(companyId ? { companyId } : {}),
            },
        };

        const allItems = await prisma.FLT_Jobsheet_Preventive_Maintenance.findMany({
            where,
            select: { jobSheetId: true, workItemId: true, workGroupId: true },
        });

        if (!allItems.length) {
            return {
                message: "Work items fetched successfully",
                data: { data: [], total: 0, page, limit },
            };
        }

        // In jobSheetIds + workItemIds
        const jobSheetIds = [...new Set(allItems.map((i) => i.jobSheetId))];
        const workItemIdsAll = [...new Set(allItems.map((i) => i.workItemId))];

        const assignedMechanics = await prisma.FLT_Mechanics_Assigned_To_Jobsheet.findMany({
            where: {
                jobSheetId: { in: jobSheetIds },
                workItemId: { in: workItemIdsAll },
                status: { codeValue: { in: ACTIVE_MECHANIC_STATUSES } },
            },
            select: { jobSheetId: true, workItemId: true },
        });

        const assignedSet = new Set(
            assignedMechanics.map((a) => `${a.jobSheetId}|${a.workItemId}`)
        );

        const targetItems = allItems.filter((i) => {
            const isAssigned = assignedSet.has(`${i.jobSheetId}|${i.workItemId}`);
            return isReassign ? isAssigned : !isAssigned;
        });

        const distinctMap = new Map();
        for (const item of targetItems) {
            if (!distinctMap.has(item.workItemId)) {
                distinctMap.set(item.workItemId, item.workGroupId);
            }
        }
        let distinctWorkItemIds = [...distinctMap.keys()];

        const WORK_ITEM_PREFIX = "workItem.";
        const workItemFilterEntries = Object.entries(filters).filter(
            ([key]) => key.startsWith(WORK_ITEM_PREFIX)
        );

        if (workItemFilterEntries.length) {
            const applyInsensitive = (val) => {
                if (
                    typeof val === 'object' && val !== null && !Array.isArray(val) &&
                    ('contains' in val || 'startsWith' in val || 'endsWith' in val) &&
                    !('mode' in val)
                ) {
                    return { ...val, mode: 'insensitive' };
                }
                return val;
            };

            const workItemFilter = {};
            for (const [key, val] of workItemFilterEntries) {
                const fieldName = key.slice(WORK_ITEM_PREFIX.length);
                workItemFilter[fieldName] = applyInsensitive(val);
            }

            const matchingItems = await prisma.MST_INV_Item.findMany({
                where: { id: { in: distinctWorkItemIds }, ...workItemFilter },
                select: { id: true },
                orderBy: { [sortBy]: sortOrder },
            });
            const matchingIds = new Set(matchingItems.map((i) => i.id));
            const sortedIds = matchingItems.map((i) => i.id).filter((id) => matchingIds.has(id));
            distinctWorkItemIds = sortedIds;
        }

        const total = distinctWorkItemIds.length;
        const paginatedIds = distinctWorkItemIds.slice(skip, skip + Number(limit));

        if (!paginatedIds.length) {
            return {
                message: "Work items fetched successfully",
                data: { data: [], total, page, limit },
            };
        }

        const workGroupMap = Object.fromEntries(
            paginatedIds.map((id) => [id, distinctMap.get(id)])
        );

        // Pending jobsheet count 
        const countMap = {};
        for (const item of targetItems) {
            if (paginatedIds.includes(item.workItemId)) {
                countMap[item.workItemId] = (countMap[item.workItemId] || 0) + 1;
            }
        }

        const workItems = await prisma.MST_INV_Item.findMany({
            where: { id: { in: paginatedIds } },
            select: Object.keys(select).length
                ? select
                : { id: true, itemName: true, itemCode: true },
            orderBy: { [sortBy]: sortOrder },
        });
        const workItemMap = Object.fromEntries(workItems.map((w) => [w.id, w]));

        const workGroupIds = [...new Set(Object.values(workGroupMap))];
        const workSubGroups = await prisma.MST_FLT_Item_Work_Sub_Group.findMany({
            where: { id: { in: workGroupIds } },
            select: { id: true, itemWorkSubGroup: { select: { id: true, codeValue: true } } },
        });
        const workSubGroupMap = Object.fromEntries(workSubGroups.map((w) => [w.id, w]));

        const data = paginatedIds.map((id) => ({
            workItemId: id,
            workItem: workItemMap[id] || null,
            workSubGroup: workSubGroupMap[workGroupMap[id]] || null,
            pendingJobSheets: countMap[id] || 0,
        }));

        return {
            message: "Work items fetched successfully",
            data: { data, total, page, limit },
        };
    } catch (err) {
        throw commonErrorHandler(err, "WorkItem", "searchList");
    }
};

workItemService.detailList = async (body) => {
    try {
        const {
            workItemId,
            jobSheetId,
            page = 1,
            limit = 50,
            clientId,
            companyId,
            include = {},
            select,
            search,
            reAssign = false,
        } = body;

        if (!workItemId) throw AppError.badRequest("workItemId is required");

        const isReassign = reAssign === true || reAssign === 'true';
        const skip = (Number(page) - 1) * Number(limit);

        const allowedStatusIds = await getSubmittedJobSheetStatusIds();

        // ── Case 1: reAssign = true -> Fetch assigned mechanics for this workItem ──
        if (isReassign) {
            let searchCondition = {};
            if (search && String(search).trim()) {
                const term = String(search).trim();
                searchCondition = {
                    OR: [
                        { jobSheet: { jobSheetNumber: { contains: term, mode: "insensitive" } } },
                        { jobSheet: { vehicleNumber:  { contains: term, mode: "insensitive" } } },
                        { name: { contains: term, mode: "insensitive" } },
                    ],
                };
            }

            const where = {
                workItemId,
                ...(jobSheetId ? { jobSheetId } : {}),
                status: { codeValue: { in: ACTIVE_MECHANIC_STATUSES } },
                jobSheet: {
                    statusId: { in: allowedStatusIds },
                    status: {
                        codeValue: { notIn: INVALID_JOBSHEET_STATUSES },
                    },
                    ...(clientId ? { clientId } : {}),
                    ...(companyId ? { companyId } : {}),
                },
                preventiveMaintenace: {
                    workStatus: { not: "Completed" },
                    isRemoved: false,
                },
                ...searchCondition,
            };

            const [data, total] = await Promise.all([
                prisma.FLT_Mechanics_Assigned_To_Jobsheet.findMany({
                    where,
                    select: {
                        id: true,
                        mechanicId: true,
                        name: true,
                        mechanicType: true,
                        status: { select: { codeValue: true } },
                        startDate: true,
                        holdDate: true,
                        jobSheet: {
                            select: { id: true, jobSheetNumber: true, vehicleNumber: true },
                        },
                        workItem: {
                            select: { id: true, itemName: true, itemCode: true },
                        },
                    },
                    orderBy: { createdAt: "desc" },
                    skip,
                    take: Number(limit),
                }),
                prisma.FLT_Mechanics_Assigned_To_Jobsheet.count({ where }),
            ]);

            return {
                message: "Assigned mechanics fetched successfully",
                data: { data, total, page, limit },
            };
        }

        // ── Case 2: reAssign = false -> Fetch unassigned JobSheets for this workItem ──
        const alreadyAssigned = await prisma.FLT_Mechanics_Assigned_To_Jobsheet.findMany({
            where: {
                workItemId,
                status: { codeValue: { in: ACTIVE_MECHANIC_STATUSES } },
            },
            select: { jobSheetId: true },
        });
        const assignedJobSheetIds = [...new Set(alreadyAssigned.map((a) => a.jobSheetId))];

        const assignmentCondition = assignedJobSheetIds.length
            ? { id: { notIn: assignedJobSheetIds } }
            : {};

        let searchCondition = {};
        if (search && String(search).trim()) {
            const term = String(search).trim();
            searchCondition = {
                OR: [
                    { jobSheetNumber: { contains: term, mode: "insensitive" } },
                    { vehicleNumber:  { contains: term, mode: "insensitive" } },
                ],
            };
        }

        const where = {
            workItemId,
            isRemoved: false,
            workStatus: { not: "Completed" },
            jobSheet: {
                statusId: { in: allowedStatusIds },
                status: {
                    codeValue: { notIn: INVALID_JOBSHEET_STATUSES },
                },
                ...(clientId  ? { clientId  } : {}),
                ...(companyId ? { companyId } : {}),
                ...assignmentCondition,
                ...searchCondition,
            },
        };

        const defaultInclude = {
            workItem: {
                select: { id: true, itemName: true, itemCode: true },
            },
            workGroup: {
                select: { id: true, itemWorkSubGroupId: true },
            },
            jobSheet: {
                select: {
                    id:             true,
                    jobSheetNumber: true,
                    vehicleNumber:  true,
                },
            },
        };

        const queryOptions = {
            where,
            include: Object.keys(include).length ? include : defaultInclude,
            orderBy: { jobSheet: { vehicleInDate: "desc" } },
            skip,
            take: Number(limit),
        };

        if (select && Object.keys(select).length) {
            delete queryOptions.include;
            queryOptions.select = select;
        }

        const [preventiveItems, total] = await Promise.all([
            prisma.FLT_Jobsheet_Preventive_Maintenance.findMany(queryOptions),
            prisma.FLT_Jobsheet_Preventive_Maintenance.count({ where }),
        ]);

        return {
            message: "JobSheets fetched successfully",
            data: { data: preventiveItems, total, page, limit },
        };
    } catch (err) {
        throw commonErrorHandler(err, "WorkItem", "detailList");
    }
};


function extractAssignmentItems(body) {
    const assignments = body.assignments;
    if (!Array.isArray(assignments) || !assignments.length) {
        throw AppError.badRequest("assignments array is required");
    }

    const list = [];
    for (let i = 0; i < assignments.length; i++) {
        const entry = assignments[i];
        if (!entry || typeof entry !== "object") {
            throw AppError.badRequest(`assignments[${i}] must be an object`);
        }

        const { jobSheetId, workItemId, workSubGroupId, mechanics } = entry;
        if (!jobSheetId) {
            throw AppError.badRequest(`assignments[${i}].jobSheetId is required`);
        }
        if (!workItemId) {
            throw AppError.badRequest(`assignments[${i}].workItemId is required`);
        }
        if (!Array.isArray(mechanics) || !mechanics.length) {
            throw AppError.badRequest(`assignments[${i}].mechanics array is required`);
        }

        for (let j = 0; j < mechanics.length; j++) {
            const m = mechanics[j];
            const mechId = typeof m === "object" ? (m.mechanicId || m.id) : m;
            if (!mechId) {
                throw AppError.badRequest(`assignments[${i}].mechanics[${j}].mechanicId is required`);
            }
            list.push({
                jobSheetId,
                workItemId,
                workSubGroupId: workSubGroupId || (typeof m === "object" ? m.workSubGroupId : null),
                mechanicId: mechId,
            });
        }
    }

    return list;
}

workItemService.assignMechanic = async (body) => {
    try {
        const assignmentItems = extractAssignmentItems(body);

        return await prisma.$transaction(async (tx) => {
            const allJobSheetIds = [...new Set(assignmentItems.map((a) => a.jobSheetId))];
            const allMechanicIds = [...new Set(assignmentItems.map((a) => a.mechanicId))];

            // 1. Validate JobSheets exist and are not Cancelled or Closed
            const jobSheets = await tx.FLT_JobSheet_Header.findMany({
                where: { id: { in: allJobSheetIds } },
                select: { id: true, jobSheetNumber: true, status: { select: { codeValue: true } } },
            });

            if (jobSheets.length !== allJobSheetIds.length) {
                const foundIds = new Set(jobSheets.map((j) => j.id));
                const missing = allJobSheetIds.filter((id) => !foundIds.has(id));
                throw AppError.notFound(`JobSheets not found: ${missing.join(", ")}`);
            }

            for (const js of jobSheets) {
                assertJobSheetNotClosedOrCancelled(js, "assign mechanic");
            }

            // 2. Fetch mechanic masters for auto-filling metadata
            const mechanicMasters = await tx.MST_FLT_Mechanic_Master.findMany({
                where: { id: { in: allMechanicIds } },
                include: { mechanicType: { select: { codeValue: true } } },
            });
            const mechanicMasterMap = new Map(mechanicMasters.map((m) => [m.id, m]));

            // 3. Fetch preventive maintenance items for these jobsheets
            const preventives = await tx.FLT_Jobsheet_Preventive_Maintenance.findMany({
                where: {
                    jobSheetId: { in: allJobSheetIds },
                    isRemoved: false,
                },
                select: { id: true, jobSheetId: true, workItemId: true, workGroupId: true, workStatus: true },
            });

            const pmMap = new Map();
            for (const p of preventives) {
                pmMap.set(`${p.jobSheetId}|${p.workItemId}`, p);
            }

            // 4. Validate work items are not completed
            for (const item of assignmentItems) {
                const pm = pmMap.get(`${item.jobSheetId}|${item.workItemId}`);
                if (pm) {
                    assertWorkItemNotCompleted(pm, `for jobsheet ${item.jobSheetId}`);
                }
            }

            // 5. Check if any completed mechanic assignment exists
            const completedAssignments = await tx.FLT_Mechanics_Assigned_To_Jobsheet.findMany({
                where: {
                    jobSheetId: { in: allJobSheetIds },
                    status: { codeValue: "Completed" },
                },
                select: { jobSheetId: true, workItemId: true },
            });
            const completedSet = new Set(
                completedAssignments.map((c) => `${c.jobSheetId}|${c.workItemId}`)
            );
            for (const item of assignmentItems) {
                if (completedSet.has(`${item.jobSheetId}|${item.workItemId}`)) {
                    throw AppError.badRequest(
                        `Cannot assign mechanic. Work is already completed for jobsheet ${item.jobSheetId}`
                    );
                }
            }

            // 6. Check existing active mechanics to prevent re-assigning same mechanic to same work item
            await assertMechanicsNotAlreadyAssignedBatch(tx, assignmentItems, mechanicMasterMap);

            const statusRecord = await getPendingMechanicStatus(tx);
            const toInsert = [];

            for (const item of assignmentItems) {
                const pm = pmMap.get(`${item.jobSheetId}|${item.workItemId}`);
                const workSubGroupId = item.workSubGroupId || pm?.workGroupId || null;

                if (!workSubGroupId) {
                    throw AppError.badRequest(
                        `workSubGroupId is required for work item ${item.workItemId} on jobsheet ${item.jobSheetId}`
                    );
                }

                const master = mechanicMasterMap.get(item.mechanicId);
                if (!master && !item.name) {
                    throw AppError.notFound(`Mechanic with ID '${item.mechanicId}' not found in mechanic master`);
                }
                const name = item.name || master?.name;
                if (!name) {
                    throw AppError.badRequest(`Name is required for mechanic '${item.mechanicId}'`);
                }
                const mechanicType = item.mechanicType || master?.mechanicType?.codeValue;
                if (!mechanicType) {
                    throw AppError.badRequest(`Mechanic type is required for mechanic '${item.mechanicId}'`);
                }
                const email = item.email || master?.email || null;
                const phone = item.phone || master?.phone || null;

                toInsert.push({
                    jobSheetId: item.jobSheetId,
                    workItemId: item.workItemId,
                    workSubGroupId,
                    preventiveMaintenaceId: pm?.id || null,
                    mechanicId: item.mechanicId,
                    mechanicType,
                    name,
                    email,
                    phone,
                    statusId: statusRecord?.id || null,
                });
            }

            let createdCount = 0;
            if (toInsert.length > 0) {
                const created = await tx.FLT_Mechanics_Assigned_To_Jobsheet.createMany({
                    data: toInsert,
                });
                createdCount = created.count;
            }

            return {
                message: "Mechanic(s) assigned successfully",
                data: {
                    assignedCount: createdCount,
                    jobSheetsCount: allJobSheetIds.length,
                    itemsCount: toInsert.length,
                },
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "WorkItem", "assignMechanic");
    }
};

workItemService.reassignMechanic = async (body) => {
    try {
        const {
            assignmentId,
            mechanicId: newMechanicId,
            remarks,
            name: customName,
            mechanicType: customType,
            email: customEmail,
            phone: customPhone,
        } = body;

        if (!assignmentId) {
            throw AppError.badRequest("assignmentId is required");
        }
        if (!newMechanicId) {
            throw AppError.badRequest("mechanicId is required");
        }

        return await prisma.$transaction(async (tx) => {
            // Direct lookup in FLT_Mechanics_Assigned_To_Jobsheet by id
            const oldAssignment = await tx.FLT_Mechanics_Assigned_To_Jobsheet.findUnique({
                where: { id: assignmentId },
                include: {
                    status: { select: { id: true, codeValue: true } },
                    jobSheet: { select: { id: true, jobSheetNumber: true, status: { select: { codeValue: true } } } },
                    preventiveMaintenace: { select: { id: true, workStatus: true, isRemoved: true } },
                },
            });

            if (!oldAssignment) {
                throw AppError.notFound("Mechanic assignment not found");
            }

            // 1. JobSheet status check: Cancelled or Closed me reassign allowed nahi
            assertJobSheetNotClosedOrCancelled(oldAssignment.jobSheet || { id: oldAssignment.jobSheetId }, "reassign mechanic");

            // 2. Validation Rule 1: agar wo work complete h to m assign nhi kr skta
            const pm = oldAssignment.preventiveMaintenace;
            assertWorkItemNotCompleted(pm);

            // 3. Validation Rule 2: agar workitem status Pending nhi h mtlb start ho gya kaam to m usko remove nhi kr skta
            assertCanRemoveMechanic(oldAssignment, pm);

            // 4. Fetch master data for new mechanic to auto-fill metadata
            const master = await tx.MST_FLT_Mechanic_Master.findUnique({
                where: { id: newMechanicId },
                include: { mechanicType: { select: { codeValue: true } } },
            });
            if (!master) {
                throw AppError.notFound("Mechanic not found in master");
            }

            if (oldAssignment.mechanicId === newMechanicId) {
                throw AppError.badRequest(
                    `Mechanic (${master.name || newMechanicId}) is already assigned to this work item.`
                );
            }

            // 5. Check if new mechanic is already actively assigned to this work item
            await assertMechanicNotAlreadyAssigned(
                tx,
                oldAssignment.jobSheetId,
                oldAssignment.workItemId,
                newMechanicId,
                master.name
            );

            // 6. Fetch Pending status
            const pendingStatus = await getPendingMechanicStatus(tx);

            const name = customName || master.name;
            if (!name) {
                throw AppError.badRequest("Name is required for mechanic");
            }
            const mechanicType = customType || master.mechanicType?.codeValue;
            if (!mechanicType) {
                throw AppError.badRequest("Mechanic type is required for mechanic");
            }
            const email = customEmail || master.email || null;
            const phone = customPhone || master.phone || null;

            // 7. Delete old assignment & its work logs (array se completely remove)
            await tx.FLT_Mechanic_Work_Log.deleteMany({
                where: { assignmentId: oldAssignment.id },
            });
            await tx.FLT_Mechanics_Assigned_To_Jobsheet.delete({
                where: { id: oldAssignment.id },
            });

            // 8. Create new assignment
            const newAssignment = await tx.FLT_Mechanics_Assigned_To_Jobsheet.create({
                data: {
                    jobSheetId: oldAssignment.jobSheetId,
                    workItemId: oldAssignment.workItemId,
                    preventiveMaintenaceId: oldAssignment.preventiveMaintenaceId,
                    workSubGroupId: oldAssignment.workSubGroupId,
                    mechanicId: newMechanicId,
                    mechanicType,
                    name,
                    email,
                    phone,
                    statusId: pendingStatus.id,
                },
                include: {
                    status: { select: { id: true, codeValue: true } },
                    workSubGroup: { select: { id: true, itemWorkSubGroupName: true } },
                    workItem: { select: { id: true, itemName: true, itemCode: true } },
                },
            });

            // 9. Create work log for new assignment
            await tx.FLT_Mechanic_Work_Log.create({
                data: {
                    assignmentId: newAssignment.id,
                    mechanicId: newAssignment.mechanicId,
                    status: "Pending",
                    remarks: remarks || "Reassigned mechanic",
                },
            });

            return {
                message: "Mechanic reassigned successfully",
                data: newAssignment,
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "WorkItem", "reassignMechanic");
    }
};

workItemService.addMechanic = async (body) => {
    try {
        const rawAssignments = Array.isArray(body.assignments)
            ? body.assignments
            : (body.jobSheetId && body.workItemId ? [body] : (Array.isArray(body) ? body : []));

        if (!rawAssignments.length) {
            throw AppError.badRequest("jobSheetId, workItemId, and mechanics are required");
        }

        return await prisma.$transaction(async (tx) => {
            const allCreatedAssignments = [];

            for (let i = 0; i < rawAssignments.length; i++) {
                const entry = rawAssignments[i];
                const { jobSheetId, workItemId, mechanics } = entry;

                if (!jobSheetId) {
                    throw AppError.badRequest(`jobSheetId is required`);
                }
                if (!workItemId) {
                    throw AppError.badRequest(`workItemId is required`);
                }
                if (!Array.isArray(mechanics) || !mechanics.length) {
                    throw AppError.badRequest(`mechanics array is required`);
                }

                // 1. Validate JobSheet exists and is not Cancelled or Closed
                const jobSheet = await tx.FLT_JobSheet_Header.findUnique({
                    where: { id: jobSheetId },
                    select: { id: true, jobSheetNumber: true, status: { select: { codeValue: true } } },
                });

                if (!jobSheet) {
                    throw AppError.notFound(`JobSheet not found: ${jobSheetId}`);
                }

                assertJobSheetNotClosedOrCancelled(jobSheet, "add mechanic");

                // 2. Validate Work Item on this JobSheet
                const pm = await tx.FLT_Jobsheet_Preventive_Maintenance.findFirst({
                    where: { jobSheetId, workItemId, isRemoved: false },
                    select: { id: true, workGroupId: true, workStatus: true },
                });

                if (!pm) {
                    throw AppError.notFound(`Work item not found on JobSheet (${jobSheet.jobSheetNumber || jobSheetId})`);
                }

                assertWorkItemNotCompleted(pm, `on JobSheet (${jobSheet.jobSheetNumber || jobSheetId})`);

                // 3. Check if any completed mechanic assignment exists
                const completedAssignment = await tx.FLT_Mechanics_Assigned_To_Jobsheet.findFirst({
                    where: {
                        jobSheetId,
                        workItemId,
                        status: { codeValue: "Completed" },
                    },
                });
                if (completedAssignment) {
                    throw AppError.badRequest(
                        `Cannot add mechanic. Work is already completed on JobSheet (${jobSheet.jobSheetNumber || jobSheetId}).`
                    );
                }

                // 4. Pending status for mechanic
                const pendingStatus = await getPendingMechanicStatus(tx);

                // 5. Validate mechanics in master
                const mechanicIds = mechanics
                    .map((m) => (typeof m === "object" ? (m.mechanicId || m.id) : m))
                    .filter(Boolean);

                if (!mechanicIds.length) {
                    throw AppError.badRequest("At least one valid mechanicId is required in mechanics array");
                }

                const masters = await tx.MST_FLT_Mechanic_Master.findMany({
                    where: { id: { in: mechanicIds } },
                    include: { mechanicType: { select: { codeValue: true } } },
                });
                const masterMap = new Map(masters.map((m) => [m.id, m]));

                const missingMechanics = mechanicIds.filter((id) => !masterMap.has(id));
                if (missingMechanics.length) {
                    throw AppError.notFound(`Mechanic(s) not found in master: ${missingMechanics.join(", ")}`);
                }

                // 6. Check existing active mechanics to prevent re-adding already assigned mechanic
                const itemsToCheck = mechanics
                    .map((m) => {
                        const mechId = typeof m === "object" ? (m.mechanicId || m.id) : m;
                        return {
                            jobSheetId,
                            workItemId,
                            mechanicId: mechId,
                            name: (typeof m === "object" && m.name) || masterMap.get(mechId)?.name,
                        };
                    })
                    .filter((i) => Boolean(i.mechanicId));

                await assertMechanicsNotAlreadyAssignedBatch(tx, itemsToCheck, masterMap);

                const workSubGroupId = entry.workSubGroupId || pm.workGroupId;

                for (const m of mechanics) {
                    const mechId = typeof m === "object" ? (m.mechanicId || m.id) : m;
                    if (!mechId) continue;

                    const master = masterMap.get(mechId);
                    if (!master && !(typeof m === "object" && m.name)) {
                        throw AppError.notFound(`Mechanic with ID '${mechId}' not found in mechanic master`);
                    }
                    const name = (typeof m === "object" && m.name) || master?.name;
                    if (!name) {
                        throw AppError.badRequest(`Name is required for mechanic '${mechId}'`);
                    }
                    const mechanicType = (typeof m === "object" && m.mechanicType) || master?.mechanicType?.codeValue;
                    if (!mechanicType) {
                        throw AppError.badRequest(`Mechanic type is required for mechanic '${mechId}'`);
                    }
                    const email = (typeof m === "object" && m.email) || master?.email || null;
                    const phone = (typeof m === "object" && m.phone) || master?.phone || null;

                    // Create new assignment without affecting existing ones
                    const newAssignment = await tx.FLT_Mechanics_Assigned_To_Jobsheet.create({
                        data: {
                            jobSheetId,
                            workItemId,
                            workSubGroupId,
                            preventiveMaintenaceId: pm.id,
                            mechanicId: mechId,
                            mechanicType,
                            name,
                            email,
                            phone,
                            statusId: pendingStatus.id,
                        },
                        include: {
                            status: { select: { id: true, codeValue: true } },
                            workItem: { select: { id: true, itemName: true, itemCode: true } },
                        },
                    });

                    // Create work log for newly added mechanic
                    await tx.FLT_Mechanic_Work_Log.create({
                        data: {
                            assignmentId: newAssignment.id,
                            mechanicId: newAssignment.mechanicId,
                            status: "Pending",
                            remarks: "Added mechanic",
                        },
                    });

                    allCreatedAssignments.push(newAssignment);
                }
            }

            return {
                message: "Mechanic(s) added successfully",
                data: {
                    addedCount: allCreatedAssignments.length,
                    assignments: allCreatedAssignments,
                },
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, "WorkItem", "addMechanic");
    }
};

module.exports = workItemService;