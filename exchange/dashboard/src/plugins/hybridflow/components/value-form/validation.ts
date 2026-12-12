import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { customizeValidator } from '@rjsf/validator-ajv8';
import { createSchemaUtils, getSchemaType, type RJSFSchema, type RJSFValidationError, type UiSchema } from '@rjsf/utils';
import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019';
import Ajv2020 from 'ajv/dist/2020';
import AjvDraft04 from 'ajv-draft-04';
import draft06 from 'ajv/dist/refs/json-schema-draft-06.json';

export function fieldLabel(name: string): string {
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function friendlyErrors(errors: RJSFValidationError[]): RJSFValidationError[] {
    return errors.map(error => {
        const params = error.params ?? {};
        let message: string;
        switch (error.name) {
            case 'required': message = 'Complete “' + (error.title || fieldLabel(params.missingProperty)) + '”.'; break;
            case 'enum': case 'const': case 'oneOf': case 'anyOf': message = 'Choose one of the available answers.'; break;
            case 'minLength': message = 'Enter at least ' + params.limit + ' characters.'; break;
            case 'maxLength': message = 'Use at most ' + params.limit + ' characters.'; break;
            case 'minimum': message = 'Enter ' + params.limit + ' or more.'; break;
            case 'maximum': message = 'Enter ' + params.limit + ' or less.'; break;
            case 'minItems': message = 'Add at least ' + params.limit + ' items.'; break;
            case 'maxItems': message = 'Keep at most ' + params.limit + ' items.'; break;
            case 'type': {
                const hints: Record<string, string> = { string: 'Enter text.', number: 'Enter a number.', integer: 'Enter a whole number.',
                    boolean: 'Choose Yes or No.', object: 'Enter the named fields.', array: 'Enter a list of items.', null: 'Choose No value.' };
                message = hints[params.type] || 'Choose a value that fits this field.';
                break;
            }
            case 'format': message = 'Enter a valid ' + params.format + '.'; break;
            case 'additionalProperties': case 'unevaluatedProperties':
                message = 'Remove the extra field “' + (params.additionalProperty ?? params.unevaluatedProperty) + '”.'; break;
            default: message = 'This answer does not meet the requirements for this field.';
        }
        return { ...error, message, stack: message };
    });
}

// Keep the validator with this schema. Two boards may use the same $id for different definitions.
function compile(schema: JsonSchema) {
    const definition: RJSFSchema = typeof schema === 'boolean' ? (schema ? {} : { not: {} }) : schema as RJSFSchema;
    const dialect = definition.$schema ?? '';
    const AjvClass = dialect.includes('/draft-04/') ? AjvDraft04
        : /\/draft-0[67]\//.test(dialect) ? Ajv
        : dialect.includes('/2019-09/') ? Ajv2019 : Ajv2020;
    const validator = customizeValidator({
        AjvClass,
        additionalMetaSchemas: dialect.includes('/draft-06/') ? [draft06] : [],
        ajvOptionsOverrides: { addUsedSchema: false },
    });
    validator.ajv.compile(definition);
    const utils = createSchemaUtils(validator, definition);
    return { definition, validator, utils, validate: (value: unknown, uiSchema?: UiSchema) =>
        validator.validateFormData(value, definition, undefined, friendlyErrors, uiSchema) };
}

export type FormContract = ReturnType<typeof compile>;
const cache = new WeakMap<object, FormContract | null>();
const allowAnything: JsonSchema = {};
const allowNothing: JsonSchema = { not: {} };

export function formContract(schema?: JsonSchema): FormContract | null {
    if (schema === undefined) return null;
    const key = schema === true ? allowAnything : schema === false ? allowNothing : schema;
    if (!key || typeof key !== 'object' || Array.isArray(key)) return null;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    try {
        const result = compile(key);
        cache.set(key, result);
        return result;
    } catch {
        cache.set(key, null);
        return null;
    }
}

// A blank form can submit an empty collection if the declared schema accepts it.
export function initialFormValue(contract: FormContract) {
    const resolved = contract.utils.retrieveSchema(contract.definition);
    const type = getSchemaType(resolved);
    if (type === 'object') return {};
    if (type === 'array' || resolved.prefixItems || resolved.items) return [];
    return undefined;
}
