/**
 * @typedef {Object} AzureRawSnapshot
 * @property {Array<Object>} catalog Suscripciones accesibles, incluidas las deshabilitadas.
 * @property {string[]} tagKeys
 * @property {Array<{id: string, headers: string[]|string, rows: Object[]}>} reports Filas brutas del documento de Storage.
 * @property {Object[]} totals
 * @property {Object[]} tags
 * @property {boolean} [diskOwnershipCollected] El colector consultó managedBy de los discos.
 *
 * @typedef {Object} AzureSnapshot
 * @property {Object<string, {headers: string[], rows: string[][]}>} files
 * @property {{provider: 'azure', normalizationVersion: number, generatedAt: string, diskOwnershipCollected?: boolean}} metadata
 */
export {};
