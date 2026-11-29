const jobService = {};
const prisma = require('../../../../shared/prisma/prisma');
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const AppError = require('../../../../shared/errors/AppError');

function stripDisplayCodeFields(body) {
    delete body.code;
    delete body.jobCode;
    delete body.name;
    delete body.nameCode;
}

function buildNestedWrite(array, mapper, isUpdate = false) {
    if (!Array.isArray(array)) return undefined;

    if (array.length === 0) {
        // Explicit empty array → delete all
        return isUpdate ? { deleteMany: {} } : undefined;
    }

    return {
        ...(isUpdate ? { deleteMany: {} } : {}),
        create: array.map(mapper)
    };
}

function extractActivityBaseCode(code) {
    const match = String(code || '').match(/A\d+\)?$/);
    return match ? match[0].replace(')', '') : code;
}

async function syncLinkedActivityCodes(tx, jobId, serviceCode) {
    if (!serviceCode) return;

    const activities = await tx.MST_OPS_Activity.findMany({
        where: {
            jobMasterId: jobId,
            deleted: false,
        },
        select: {
            id: true,
            code: true,
        },
    });

    for (const activity of activities) {
        const baseCode = extractActivityBaseCode(activity.code);
        const syncedCode = `${serviceCode}-(${baseCode})`;

        await tx.MST_OPS_Activity.update({
            where: { id: activity.id },
            data: {
                code: syncedCode,
                nameCode: syncedCode,
            },
        });
    }
}

jobService.addJob = async (body) => {
    try {
        return prisma.$transaction(async (tx) => {
            stripDisplayCodeFields(body);
            await validateClientJobPayload(tx, body);

            body.jobEquipment = buildNestedWrite(
                body.jobEquipment,
                v => ({
                    equipmentId: v.equipmentId,
                    remark: v.remark,
                    locationId: v.locationId,
                    quantity: v.quantity
                })
            );

            body.jobInstruction = buildNestedWrite(
                body.jobInstruction,
                v => ({
                    instructionId: v.instructionId,
                    description: v.description
                })
            );

            body.jobResources = buildNestedWrite(
                body.jobResources,
                v => ({
                    resourceType: v.resourceType,
                    baseUom: v.baseUom,
                    baseQty: v.baseQty,
                    roleId: v.roleId,
                    qty: v.qty,
                    remark: v.remark
                })
            );

            body.materialIssues = buildNestedWrite(
                body.materialIssues,
                v => ({
                    itemId: v.itemId,
                    buildingConfigurationId : v.buildingConfigurationId ? v.buildingConfigurationId : undefined,
                    articleId: v.articleId ? v.articleId : undefined,
                    uom: v.uom,
                    quantity: v.quantity
                })
            );

            const created = await tx.MST_OPS_Job.create({ data: body });

            return {
                message: 'Job Master added successfully',
                data: created
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, 'JobMaster', 'addJob');
    }
};

jobService.updateJob = async (body, id) => {
    try {
        return prisma.$transaction(async (tx) => {
            stripDisplayCodeFields(body);

            const existing = await tx.MST_OPS_Job.findFirst({
                where: {
                    id,
                    clientId: body.clientId,
                    companyId: body.companyId,
                    deleted: false,
                },
            });

            if (!existing) throw AppError.notFound("Job not found");

            await validateClientJobPayload(tx, body, existing);

            body.jobEquipment = buildNestedWrite(
                body.jobEquipment,
                v => ({
                    equipmentId: v.equipmentId,
                    remark: v.remark,
                    locationId: v.locationId,
                    quantity: v.quantity
                }),
                true
            );

            body.jobInstruction = buildNestedWrite(
                body.jobInstruction,
                v => ({
                    instructionId: v.instructionId,
                    description: v.description
                }),
                true
            );

            body.jobResources = buildNestedWrite(
                body.jobResources,
                v => ({
                    resourceType: v.resourceType,
                    baseUom: v.baseUom,
                    baseQty: v.baseQty,
                    roleId: v.roleId,
                    qty: v.qty,
                    remark: v.remark
                }),
                true
            );

            body.materialIssues = buildNestedWrite(
                body.materialIssues,
                v => ({
                    itemId: v.itemId,
                    buildingConfigurationId : v.buildingConfigurationId ? v.buildingConfigurationId : undefined,
                    articleId: v.articleId ? v.articleId : undefined,
                    uom: v.uom,
                    quantity: v.quantity
                }),
                true
            );

            const updated = await tx.MST_OPS_Job.update({
                where: { id: existing.id },
                data: body,
                include: {
                    service: {
                        select: { serviceCode: true },
                    },
                },
            });

            await syncLinkedActivityCodes(tx, updated.id, updated.service?.serviceCode);

            return {
                message: 'Job Master updated successfully',
                data: updated
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, 'JobMaster', 'updateJob');
    }
};

async function validateClientJobPayload(tx, body, existing = null) {
    const candidate = { ...(existing || {}), ...body };

    if (!candidate.companyId) {
        throw AppError.badRequest("companyId is required");
    }

    if (!candidate.jobNameId) {
        throw AppError.badRequest("jobNameId is required");
    }

    const jobMaster = await tx.MST_OPS_Job_Master.findFirst({
        where: {
            id: candidate.jobNameId,
            deleted: false,
            isActive: true,
        },
        select: {
            id: true,
            purposeId: true,
            timeDuration: true,
            jobType: true,
            resources: true,
            materials: true,
            equipments: true,
            instructions: true,
        },
    });

    if (!jobMaster) throw AppError.notFound("Job Master not found");

    if (body.purposeId === undefined) body.purposeId = jobMaster.purposeId;
    if (body.timeDuration === undefined) body.timeDuration = jobMaster.timeDuration;
    if (body.jobType === undefined) body.jobType = jobMaster.jobType;
    if (body.resources === undefined) body.resources = jobMaster.resources;
    if (body.materials === undefined) body.materials = jobMaster.materials;
    if (body.equipments === undefined) body.equipments = jobMaster.equipments;
    if (body.instructions === undefined) body.instructions = jobMaster.instructions;
}

module.exports = jobService;
