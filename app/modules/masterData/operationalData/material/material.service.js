const materialService = {};
const prisma = require('../../../../shared/prisma/prisma');
const commonUtil = require("../../../../shared/helpers/commonUtil"); // Adjust the path as necessary
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const AppError = require('../../../../shared/errors/AppError');

const isSuperAdminOr1001User = (user, body) => {
    const role = String(user?.role || body?.createdByRole || '').trim().toLowerCase();
    const clientId = Number(user?.clientId ?? body?.clientId);
    return role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;
};

materialService.addMaterial = async (body, user) => {
    try {
        return prisma.$transaction(async (tx) => {
            const isSuperOr1001 = isSuperAdminOr1001User(user, body);
            if (!body.companyId && isSuperOr1001) {
                const defaultCompany = await tx.MST_ADM_Company.findFirst({
                    where: {
                        OR: [
                            { clientId: 1001 },
                            { active: true }
                        ]
                    },
                    orderBy: { clientId: 'asc' },
                    select: { id: true }
                });
                if (defaultCompany) {
                    body.companyId = defaultCompany.id;
                }
            }

            if (!body.companyId) {
                throw AppError.badRequest("companyId is required");
            }
            if (!body.materialGroupId) {
                throw AppError.badRequest("materialGroupId is required");
            }
            if (!body.materialName) {
                throw AppError.badRequest("materialName is required");
            }

            if (isSuperOr1001) {
                body.clientId = 1000;
            }

            // Check duplicate
            const materialData = await tx.MST_OPS_Material.findFirst({
                where: {
                    materialName: body.materialName,
                    clientId: body.clientId,
                    companyId: body.companyId,
                    deleted: false
                },
            });

            if (materialData) {
                throw AppError.badRequest("Material already exists");
            }

            // Auto-generate article code
            body.materialCode = await commonUtil.autoGenerateCode("MST_OPS_Material", "MAT", "materialCode", body.clientId, body.companyId, tx);
            body.nameCode = body.materialName + " (" + body.materialCode + ")";

            // Handle skills / instructions
            if (Array.isArray(body.Instruction) && body.Instruction.length > 0) {
                body.Instruction = {
                    create: body.Instruction.map((instructionId) => ({
                        instructionId
                    }))
                };
            }

            const created = await tx.MST_OPS_Material.create({ data: body });

            return {
                message: 'Material Master added successfully',
                data: created
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, 'Material', 'addMaterial');
    }
};

materialService.updateMaterial = async (body, id, user) => {
    try {
        return prisma.$transaction(async (tx) => {
            // Prevent duplicate names (exclude same article)
            const materialData = await tx.MST_OPS_Material.findFirst({
                where: { id },
            });

            if (!materialData) {
                throw AppError.notFound("Material not found");
            }

            const isSuperOr1001 = isSuperAdminOr1001User(user, body);
            if (!isSuperOr1001 && body.clientId !== materialData.clientId) {
                throw AppError.forbidden("You are not authorized to update this Record. Please contact your admin.");
            }

            if (isSuperOr1001) {
                body.clientId = 1000;
            }

            const materialCode = materialData.materialCode;
            const materialName = body.materialName || materialData.materialName;
            body.nameCode = materialName + " (" + materialCode + ")";

            // Replace skills / instructions if provided
            if (Array.isArray(body.Instruction)) {
                body.Instruction = {
                    deleteMany: {}, // delete all old skills for this article
                    create: body.Instruction.map((instructionId) => ({
                        instructionId
                    }))
                };
            }

            return {
                message: 'Material Master updated successfully',
                data: await tx.MST_OPS_Material.update({
                    where: { id },
                    data: body,
                })
            };
        });
    } catch (err) {
        throw commonErrorHandler(err, 'Material', 'updateMaterial');
    }
};

module.exports = materialService;



