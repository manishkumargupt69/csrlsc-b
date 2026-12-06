const onHandInventoryService = {};
const onHandInventoryRepository = require("./onHandInventory.repository");
const AppError = require('../../../../shared/errors/AppError');
const {
    getOrderBy,
    mapInventoryRecord,
    buildInventorySummary,
    buildInventoryResponse,
} = require("./onHandInventory.mapper");

onHandInventoryService.getItemInventoryByCompany = async (params) => {
    try {
        const {
            itemId,
            companyId,
            locationId,
            clientId,
            page = 1,
            limit = 50,
            sortBy = "createdAt",
            sortOrder = "desc",
            merged = true,
        } = params;

        if (!itemId) throw AppError.badRequest("itemId is required");
        if (!companyId) throw AppError.badRequest("companyId is required");

        const where = {
            itemId,
            companyId,
            ...(clientId && { clientId }),
            ...(locationId && { locationId }),
        };

        const total = await onHandInventoryRepository.countInventory(where);
        const skip = (page - 1) * limit;
        const records = await onHandInventoryRepository.findInventoryRecords(
            where,
            skip,
            limit,
            getOrderBy(sortBy, sortOrder),
        );

        const recordsWithValue = records.map(mapInventoryRecord);
        const summary = buildInventorySummary(recordsWithValue, records);

        return buildInventoryResponse(
            records,
            recordsWithValue,
            summary,
            total,
            page,
            limit,
            merged,
            params.storeId,
        );
    } catch (err) {
        throw AppError.internal(`Failed to fetch item inventory: ${err.message}`);
    }
};

module.exports = onHandInventoryService;

