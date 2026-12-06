const bayMasterService = {};
const prisma = require("../../../../shared/prisma/prisma");
const commonErrorHandler = require("../../../../shared/errors/commonErrorHandler");
const AppError = require('../../../../shared/errors/AppError');

// Add multiple BayMaster locations
bayMasterService.addBayMaster = async (body) => {
    try {

        const bayType = await prisma.MST_GBL_GeneralCode.findFirst({
            where: { codeType: "BayType" , codeValue: "Regular" }
        })

        if (!bayType) {
            throw AppError.notFound("BayType not found");
        }

        const bayLocationStatus = await prisma.MST_GBL_GeneralCode.findFirst({
            where: { codeType: "bayLocationStatus" , codeValue: "Available" }
        })

        if (!bayLocationStatus) {
            throw AppError.notFound("BayLocationStatus not found");
        }

        if (Array.isArray(body.BayMasterDetail) && body.BayMasterDetail.length > 0) {
            body.BayMasterDetail = {
                create: body.BayMasterDetail.map((bayDetail) => ({
                    typeId : bayType.id,
                    bayLocationStatusId : bayLocationStatus.id,
                    capacityVolume : 0,
                    bayCode: bayDetail.bayCode,
                    row: bayDetail.row,
                    column: bayDetail.column,
                    height: bayDetail.height,
                    locationName: bayDetail.locationName,
                })),
            };
        }

        return {
            message: 'BayMaster added successfully',
            data: await prisma.BayMaster.create({ data: body }),
        }

    } catch (err) {
        throw commonErrorHandler(err, 'BayMasterService', 'addBayMaster');
    }
};
// Update BayMaster (single or multiple)
bayMasterService.updateBayMaster = async (body) => {
    try {
        if (!body.BayMasterDetail || !Array.isArray(body.BayMasterDetail)) {
            throw AppError.badRequest('BayMasterDetail array is required');
        }

        const updatePromises = body.BayMasterDetail.map(async (bayDetail) => {
            // Find the BayMaster first
            const bayMaster = await prisma.BayMaster.findFirst({
                where: { branchId: body.branchId }
            });

            if (!bayMaster) {
                throw AppError.notFound(`BayMaster not found for branchId ${body.branchId}`);
            }

            // Find the BayMasterDetail by bayCode
            const existingDetail = await prisma.BayMasterDetail.findFirst({
                where: {
                    bayMasterId: bayMaster.id,
                    bayCode: bayDetail.bayCode
                }
            });

            if (!existingDetail) {
                throw AppError.notFound(`BayMasterDetail with bayCode ${bayDetail.bayCode} not found`);
            }

            // Update only capacityVolume and bayLocationStatusId
            return prisma.BayMasterDetail.update({
                where: { id: existingDetail.id },
                data: {
                    typeId: bayDetail.typeId ?? existingDetail.typeId,
                    capacityVolume: bayDetail.capacityVolume ?? existingDetail.capacityVolume,
                    bayLocationStatusId: bayDetail.bayLocationStatusId ?? existingDetail.bayLocationStatusId
                }
            });
        });

        const result = await Promise.all(updatePromises);

        return {
            message: 'BayMasterDetail updated successfully',
            data: result
        };
    } catch (err) {
        throw commonErrorHandler(err, 'BayMasterService', 'updateBayMaster');
    }
};

module.exports = bayMasterService;

