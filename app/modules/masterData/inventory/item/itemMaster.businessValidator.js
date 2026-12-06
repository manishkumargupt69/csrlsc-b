"use strict";

function hasValue(value) {
  return value !== undefined && value !== null && value !== "";
}

function normalizeString(value) {
  return hasValue(value) ? String(value).trim().toLowerCase() : null;
}

function normalizeBoolean(value) {
  return value === true ||
    value === 1 ||
    (typeof value === "string" &&
      ["true", "yes", "y", "1"].includes(value.trim().toLowerCase()));
}

function validateNonNegative(errors, field, value, label) {
  const number = Number(value);
  if (hasValue(value) && !Number.isNaN(number) && number < 0) {
    errors.push(`${label} cannot be negative`);
  }
}

// itemId follows the PREFIX+sequence pattern seen in real DB rows (e.g. "ITEM868", "ITEM679")
function extractItemIdSequence(itemId) {
  if (!itemId) return 0;
  const match = String(itemId).match(/(\d+)\s*$/);
  return match ? parseInt(match[1], 10) : 0;
}

function buildItemId(sequence) {
  return `ITEM${sequence}`;
}

async function validateItemMasterBusinessRows(rows, context, prisma) {
  const results = [];

  if (!Array.isArray(rows) || !rows.length) return results;

  const companyId = context?.companyId;
  const clientId = context?.clientId;

  const clientWhere = clientId === 1000
    ? { clientId }
    : { clientId: { in: [clientId, 1000] } };

  const goodsOption = await prisma.MST_GBL_GeneralCode.findFirst({
    where: {
      deleted: false,
      codeType: "GoodsService",
      codeValue: { equals: "Goods", mode: "insensitive" },
    },
    select: { id: true },
  });
  const goodsOptionId = goodsOption?.id ?? null;

  const itemCodes = [...new Set(rows.map(r => normalizeString(r.data?.itemCode)).filter(Boolean))];

  let existingItemCodes = new Set();

  if (itemCodes.length) {
    const existingItems = await prisma.MST_INV_Item.findMany({
      where: {
        deleted: false,
        companyId,
        ...clientWhere,
        itemCode: { in: itemCodes },
      },
      select: { itemCode: true },
    });

    existingItemCodes = new Set(existingItems.map(i => normalizeString(i.itemCode)));
  }

  // Seed next itemId sequence for this client
  const existingIdedItems = await prisma.MST_INV_Item.findMany({
    where: {
      clientId,
      itemId: { startsWith: 'ITEM' }
    },
    select: { itemId: true }
  });

  let nextItemIdSequence = existingIdedItems.reduce(
    (max, item) => Math.max(max, extractItemIdSequence(item.itemId)),
    0
  ) + 1;

  const nonNegativeFields = [
    ["expectedLife", "Expected life"],
    ["MRP", "MRP"],
    ["openingRate", "Opening rate"],
    ["deadStockDays", "Dead stock days"],
    ["minStockLevel", "Minimum stock level"],
    ["maxStockLevel", "Maximum stock level"],
    ["reorderLevel", "Reorder level"],
    ["reorderQty", "Reorder quantity"],
    ["leadTime", "Lead time"],
    ["safetyStock", "Safety stock"],
    ["purchasePrice", "Purchase price"],
    ["vendorLeadTime", "Vendor lead time"],
    ["moq", "Minimum order quantity"],
    ["warrantyPeriod", "Warranty period"],
  ];

  const seenItemCodes = new Set();

  for (const [index, row] of rows.entries()) {
    const rowNumber = row.rowIndex ?? index + 1;
    const data = row.data ?? {};
    const errors = [];

    const itemCode = normalizeString(data.itemCode);

    if (itemCode) {
      if (seenItemCodes.has(itemCode)) {
        errors.push(`Duplicate item code '${data.itemCode}' found in uploaded file`);
      } else {
        seenItemCodes.add(itemCode);
      }

      if (existingItemCodes.has(itemCode)) {
        errors.push(`Item code '${data.itemCode}' already exists`);
      }
    }

    nonNegativeFields.forEach(([field, label]) =>
      validateNonNegative(errors, field, data[field], label)
    );

    const discount = Number(data.discount);
    if (hasValue(data.discount) && !Number.isNaN(discount) && (discount < 0 || discount > 100)) {
      errors.push("Discount must be between 0 and 100");
    }

    const min = Number(data.minStockLevel);
    const max = Number(data.maxStockLevel);

    if (hasValue(data.minStockLevel) && hasValue(data.maxStockLevel) &&
        !Number.isNaN(min) && !Number.isNaN(max) && min > max) {
      errors.push("Minimum stock level cannot exceed maximum stock level");
    }

    const reorder = Number(data.reorderLevel);

    if (hasValue(data.reorderLevel) && hasValue(data.maxStockLevel) &&
        !Number.isNaN(reorder) && !Number.isNaN(max) && reorder > max) {
      errors.push("Reorder level cannot exceed maximum stock level");
    }

    if (normalizeBoolean(data.isFixedAsset)) {
      if (!hasValue(data.assetCodePrefix)) {
        errors.push("Asset code prefix is required for fixed assets");
      }
      if (!hasValue(data.assetTypeId)) {
        errors.push("Asset type is required for fixed assets");
      }
      if (!hasValue(data.depreciationMethodId)) {
        errors.push("Depreciation method is required for fixed assets");
      }
    }

    if (normalizeBoolean(data.invTracking) && !hasValue(data.invTrackingMethodId)) {
      errors.push("Tracking method is required when inventory tracking is enabled");
    }

    const isGoods = goodsOptionId !== null && data.goodsServiceId === goodsOptionId;

    if (isGoods) {
      if (!hasValue(data.makeId)) {
        errors.push("OEM is required when Item Nature is Goods");
      }
      if (!hasValue(data.weightuom)) {
        errors.push("Weight UOM is required when Item Nature is Goods");
      }
      if (!hasValue(data.volumeUom)) {
        errors.push("Volume UOM is required when Item Nature is Goods");
      }
    }

    let proceedData = null;

    if (!errors.length) {
      const itemId = buildItemId(nextItemIdSequence);
      nextItemIdSequence += 1;

      proceedData = {
        ...data,
        itemId,
        nameCode: `${data.itemName} (${itemId})`
      };
    }

    results.push({
      rowIndex: rowNumber,
      errors,
      proceedData
    });
  }

  return results;
}

module.exports = {
  validateItemMasterBusinessRows,
};