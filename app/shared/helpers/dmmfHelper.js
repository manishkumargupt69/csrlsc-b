const { Prisma } = require('@prisma/client');
const fs = require('fs');
const path = require('path');
const AppError = require('../errors/AppError');

// cachedModelMap: Map<modelName, model> — built once, reused on all requests
let cachedModelMap = null;
let loadingPromise = null; // prevents concurrent duplicate getDMMF calls

async function getFullSchema() {
    const schemaDir = path.join(__dirname, '../../../prisma/schema');
    const mainSchemaPath = path.join(schemaDir, 'schema.prisma');
    const mainSchema = fs.readFileSync(mainSchemaPath, 'utf8');

    const modelFiles = fs.readdirSync(schemaDir)
        .filter(f => f.endsWith('.prisma') && f !== 'schema.prisma');

    const modelSchemas = modelFiles
        .map(f => fs.readFileSync(path.join(schemaDir, f), 'utf8'))
        .join('\n');

    return mainSchema + '\n' + modelSchemas;
}

async function loadModels() {
    if (cachedModelMap) return cachedModelMap;

    // If already loading, wait for the same promise — don't trigger a second getDMMF
    if (!loadingPromise) {
        loadingPromise = (async () => {
            const models = Prisma?.dmmf?.datamodel?.models;

            if (Array.isArray(models) && models.length) {
                cachedModelMap = new Map(models.map(m => [m.name, m]));
                loadingPromise = null;
                return;
            }

            const { getDMMF } = require('@prisma/internals');
            const datamodel = await getFullSchema();
            const dmmf = await getDMMF({ datamodel });
            cachedModelMap = new Map(dmmf.datamodel.models.map(m => [m.name, m]));
            loadingPromise = null;
        })();
    }

    await loadingPromise;
    return cachedModelMap;
}

async function getModel(modelName) {
    let modelMap = await loadModels();
    let model = modelMap.get(modelName);
    if (!model) {
        try {
            const { getDMMF } = require('@prisma/internals');
            const datamodel = await getFullSchema();
            const dmmf = await getDMMF({ datamodel });
            modelMap = new Map(dmmf.datamodel.models.map(m => [m.name, m]));
            cachedModelMap = modelMap;
            model = modelMap.get(modelName);
        } catch (_) {}
    }
    return model;
}

async function getModelFieldsWithTypes(modelName) {
    const model = await getModel(modelName);
    if (!model) throw AppError.notFound(`Model ${modelName} not found`);

    const fieldTypes = {};
    model.fields.forEach((field) => {
        if (!field.relationName) {
            fieldTypes[field.name] = {
                type: field.type,
                isRequired: field.isRequired,
                isList: field.isList,
                kind: field.kind,
            };
        }
    });

    return fieldTypes;
}

async function getModelFieldNames(modelName) {
    const model = await getModel(modelName);
    if (!model) throw AppError.notFound(`Model ${modelName} not found`);

    return model.fields.map(field => field.name);
}

async function getRelationType(modelName, relationField) {
    const model = await getModel(modelName);
    if (!model) return false;

    const field = model.fields.find(f => f.name === relationField);
    if (!field) return false;

    return field.isList === true;
}

async function getRelatedModelName(modelName, relationField) {
    const model = await getModel(modelName);
    if (!model) return null;

    const field = model.fields.find(f => f.name === relationField);
    if (!field || !field.relationName) return null;

    return field.type;
}

module.exports = { loadModels, getModel, getModelFieldsWithTypes, getModelFieldNames, getRelationType, getRelatedModelName };


