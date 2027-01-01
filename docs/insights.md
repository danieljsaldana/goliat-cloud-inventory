# Insights · Goliat Cloud Inventory 1.1.0

[English](#english)

Abre `/es/insights/` y selecciona una suscripción. El filtro se comparte con Inventario. Los resultados son de consulta: Goliat no modifica recursos de Azure. El botón de recarga vuelve a consultar los datos ya importados.

![Resumen de la demo con 218 recursos, 13 cambios, ahorro potencial ficticio y evolución de la gobernanza](insights-demo.webp)

- **Resumen**: recursos analizados, cambios respecto a la captura anterior, ahorro potencial mensual y puntuación de gobernanza. El gráfico de evolución incluye hasta doce capturas. Cada sector del gráfico de ahorro y su leyenda abren la categoría correspondiente.
- **Cambios** (`/es/insights/changes/`): elige dos fechas. Filtra altas, modificaciones o ausencias y consulta los valores anterior y posterior. Pulsa un nombre para abrir su historial. «Historial por recurso» también permite buscar recursos sin cambios recientes.
- **Ahorro** (`/es/insights/savings/`): revisa los candidatos por motivo, importe y moneda. Consulta los supuestos de cálculo más abajo.
- **Gobernanza** (`/es/insights/governance/`): selecciona una regla para filtrar los incumplimientos y consultar las recomendaciones.

Cuando hay importes en varias monedas, el selector de moneda aparece en Resumen y Ahorro. La selección se conserva al navegar entre ambas vistas. Puedes copiar la URL para conservar el filtro de categoría o regla; la suscripción se guarda en el navegador.

Si una consulta falla, «Reintentar» conserva las fechas y la simulación de reglas. Si una captura ya no está disponible, elige «Comparar las últimas capturas» para actualizar las dos fechas.

«Exportar CSV» incluye todas las filas que coinciden con la búsqueda y el filtro, incluidas las de otras páginas. En Cambios hay una fila por propiedad modificada. En Resumen se exporta la serie de gobernanza, el número de suscripciones con cobertura por fecha y los indicadores de la última captura seleccionada. Si una fecha carece de cobertura, el recuento de recursos queda en blanco. Los ficheros usan UTF-8 y fechas ISO 8601.

## Probar la demostración

[Abre la demo interactiva](https://danieljsaldana.github.io/goliat-cloud-inventory/#insights) para explorar doce capturas de ejemplo desde el navegador. En **Ahorro**, busca `vm-demo-004` y pulsa el nombre para ver cuándo se detuvo. En **Reglas**, añade `owner` a las etiquetas obligatorias: la puntuación del conjunto cambia de 93 a 49. Recarga la página para deshacer la simulación.

Tras configurar [PostgreSQL y el acceso demo](../README.es.md#inicio-rápido), ejecuta:

```bash
npm run db:init
npm run db:seed:history
npm run dev
```

La semilla histórica crea doce capturas. Busca `vm-demo-001` para ver cómo cambió de tamaño. En una base vacía también aparecen un plan vacío y discos sin asociar. Si ya existe la semilla básica, se conserva su captura actual y se añaden las anteriores. El comando es repetible, se ejecuta en una transacción y rechaza datos ajenos a la demostración y `NODE_ENV=production`.

Los importes de Insights para `demo-seed` son ficticios. Una sesión demo puede simular reglas en `sessionStorage` cuando el inventario es de prueba. «Finalizar simulación» recupera la configuración compartida. Las peticiones de simulación y guardado requieren el origen de `AUTH_URL` (o `SITE_URL` si falta).

## Historial de Azure

La [Function](azure-function.md) publica `azure/latest.json`. Programa `npm run collect:azure` tras cada publicación que quieras conservar. También puedes iniciar la generación e importación desde «Actualizar» en Inventario. La fecha usada es la de generación del documento. El mismo ETag activo no genera otra captura. Las publicaciones sobrescritas en Storage antes de importarlas quedan fuera del historial.

El servidor examina hasta 90 capturas completas del mismo origen, cuenta de Storage, contenedor y blob. Limita los datos al tenant y a las suscripciones cubiertas por el inventario activo. Compara los recursos por ID ARM sin distinguir mayúsculas y verifica la cobertura de cada suscripción en ambos extremos. Las columnas deben existir en ambas capturas; las etiquetas se comparan por clave, independientemente del orden y las mayúsculas de la clave. Los valores conservan su capitalización.

En AKS, los cambios de tamaño, número de nodos y escalado automático aparecen en el historial del clúster, identificados por grupo de nodos. En las listas de identificadores ARM de interfaces de red, subredes y servicios de Private Link, Insights ignora el orden y las diferencias de mayúsculas. Si cambia un identificador, el historial y el CSV conservan los valores originales.

En las redes virtuales, el historial identifica cada subred por su nombre. En los grupos de seguridad de red (NSG), distingue las reglas personalizadas de las predeterminadas. Por ejemplo, si una regla pasa de `Deny` a `Allow`, el cambio aparece en la tabla, el historial del grupo y el CSV aunque el número de reglas siga siendo el mismo.

Si una captura antigua carece de las columnas que identifican las subredes, las reglas o los grupos de nodos, Insights omite la comparación de esos elementos y sigue comparando las propiedades del recurso principal. Una lista vacía con las columnas necesarias sí permite detectar que se retiró el último elemento. Si faltan `id`, `subscriptionId` o `type` en el propio informe `resources`, la captura queda sin cobertura de recursos.

La Function solo recoge recursos de suscripciones `Enabled`. Una suscripción en otro estado, por ejemplo `Warned` o `PastDue`, aparece sin cobertura. Sus recursos no se cuentan como bajas. El historial vuelve a marcar una primera observación cuando se recupera la cobertura. Si varían las suscripciones cubiertas, incluso manteniendo el mismo número, el gráfico omite la variación de puntuación. Si falta el identificador de tenant, se puede consultar la captura activa, pero no se enlaza con las anteriores.

Una ausencia significa que el recurso dejó de aparecer en el inventario. La fecha indica cuándo se observó el cambio. Las capturas no identifican al autor ni permiten confirmar la hora de eliminación. Con una sola captura se pueden evaluar ahorro y gobernanza; las comparaciones requieren dos. El límite de consulta no borra filas: define una política de retención de PostgreSQL adecuada para tu organización.

## Ahorro

Se revisan discos con `diskState=Unattached` sin propietario, App Service Plans de nivel de pago reconocido (incluidos `WorkflowStandard`, `Premium0V3`, `PremiumMV3` y `PremiumMV4`) con `numberOfSites=0` y sin aplicaciones enlazadas, y VM con `PowerState/stopped` que siguen asignadas. Las VM desasignadas quedan excluidas.

Actualiza también la [Function](azure-function.md): las versiones anteriores dejaban vacía la columna `managedBy`. Si la captura no confirma que se consultó el propietario, el disco queda fuera de las oportunidades de ahorro. Los cambios de propietario requieren dos capturas que incluyan ese dato. El resto de las propiedades se sigue comparando.

Para un inventario real se consulta [FinOps](finops.md) con `ActualCost` del mes natural UTC anterior a la captura. Se suman cargos y créditos antes de impuestos por suscripción, ID ARM y moneda. Los saldos negativos se limitan a cero. Si faltan permisos, no hay coincidencia o el mes queda fuera de los doce meses de FinOps, el importe se muestra como «—» y se excluye del total. Los importes de monedas distintas se presentan por separado.

El importe mensual es una referencia del gasto histórico. La proyección anual multiplica ese valor por doce. Comprueba uso, dependencias, copias, reservas y licencias antes de actuar; parte del coste puede mantenerse.

## Gobernanza y permisos

Cada recurso se evalúa una vez por regla aplicable. La puntuación es `redondear(100 × superadas / evaluadas)`. Los valores desconocidos se contabilizan aparte. Si no hay comprobaciones evaluables, se muestra «—». Toda la serie se calcula con las reglas vigentes.

- Etiquetas: `environment` y `cost_center` por defecto. Se admiten hasta 12 nombres distintos con valores no vacíos. Borra la lista para desactivar la regla.
- Nombres: minúsculas, dígitos y guiones por defecto. También se permiten palabras separadas por guiones, un prefijo literal o desactivar la regla.
- Seguridad: HTTPS obligatorio para aplicaciones web y cuentas de almacenamiento, bloqueo del acceso anónimo a blobs y TLS mínimo 1.2 para almacenamiento. Cada comprobación se puede activar por separado.

Los administradores autorizados de Entra ID pueden guardar reglas compartidas para todo el despliegue. Ejecuta `npm run db:init` al actualizar para crear `insight_rules` y los [índices del historial](backend.md) entre importaciones. Las capturas anteriores se conservan. Si la tabla aún no existe, el análisis usa los valores predeterminados y el guardado queda deshabilitado. Si otro administrador modifica las reglas, recarga la sección antes de volver a guardar.

## API

| Método y ruta                    | Contrato                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /api/insights/`             | `scope`, `from` y `to` opcionales: UUID de suscripción y capturas. Devuelve catálogo, cambios, reglas y métricas. |
| `GET /api/insights/history/`     | `id`: ID ARM codificado en la URL. Devuelve el número de capturas cubiertas y los eventos observados.             |
| `POST /api/insights/`            | JSON `{ "rules": … }`. Simulación de solo lectura con sesión demo e inventario de prueba.                         |
| `PUT /api/admin/insights/rules/` | JSON `{ "version": …, "rules": … }`. Administrador de Entra ID; `409` si la versión cambió.                       |

En `GET` y `POST /api/insights/`, el parámetro opcional `view` limita los resultados a una vista: `overview`, `changes`, `savings` o `governance`. Resumen incluye las métricas de gobernanza y su evolución; el detalle de incumplimientos se devuelve en Gobernanza. Omite `view` para recibir el análisis completo.

Las lecturas usan el mismo control de acceso que Inventario. Los cuerpos JSON admiten hasta 8192 bytes. Las respuestas son privadas y sin caché HTTP. Los parámetros no seleccionan endpoints de Azure.

## English

Open `/en/insights/` and select a subscription. Inventory uses the same filter. Refresh reloads imported data. Insights leaves Azure resources unchanged.

- **Overview**: resource count, recent changes, monthly savings potential and a governance trend covering up to twelve snapshots. Select a chart segment or its legend to open the corresponding savings category.
- **Change tracking** (`/en/insights/changes/`): select two snapshots, filter by change type and review before/after values. Open a resource's history from its row or search for a current resource.
- **Savings hub** (`/en/insights/savings/`): review unattached disks without owners, empty paid App Service Plans without linked applications and stopped, allocated VMs. Deallocated VMs are excluded.
- **Governance** (`/en/insights/governance/`): select a rule to see failed checks and suggested actions. The score is the rounded percentage of passed checks among evaluated checks. Unknown values are excluded; the current rules apply to the entire series.

When costs are available in multiple currencies, Overview and Savings hub share a currency selector. Copy the URL to keep a category or rule filter. The browser stores your subscription selection.

After a failed request, **Retry** keeps the selected dates and any simulated rules. If a snapshot is no longer available, select **Compare latest snapshots** to reset the dates.

CSV exports cover all filtered rows across pages. Changes are exported as one row per modified property. Overview exports the governance series, the subscription count covered on each date and the latest snapshot's indicators. The resource count is blank on dates with no coverage.

`GET` and `POST /api/insights/` accept an optional `view` parameter: `overview`, `changes`, `savings` or `governance`. Overview returns governance metrics and the trend. Governance also includes failed checks by resource. Omit `view` for the full analysis. Each request checks current access, coverage and rules before reusing results for immutable snapshots.

### Azure history

Schedule `npm run collect:azure` after each [Function](azure-function.md) publication you want to retain. The Inventory refresh action also triggers collection and import. The active blob ETag is deduplicated. A publication overwritten before import cannot be recovered from `latest.json`.

Insights examines up to 90 complete snapshots from the same feed, storage account, container and blob. History is limited to the active inventory's tenants and subscriptions. Comparisons require coverage at both dates. ARM IDs and tag keys are case-insensitive; tag values keep their original case. A missing resource is an observation at collection time. Snapshots cannot identify the actor or exact time of deletion. Configure database retention separately.

AKS cluster history identifies node pool changes by pool name, including VM size, node count and autoscaling. Insights ignores ordering and case in lists of ARM IDs for network interfaces, subnets and Private Link services. When an ID changes, history and CSV retain the original values.

Virtual network history identifies each subnet by name. Network security group (NSG) history distinguishes custom and default rules. For example, a rule changing from `Deny` to `Allow` appears in the table, group history and CSV even when the rule count stays the same.

If an older snapshot lacks the columns needed to identify subnets, rules or node pools, Insights skips those comparisons and still compares the parent resource’s properties. An empty list with the required columns can show the removal of the last item. A snapshot lacks resource coverage if its `resources` report omits `id`, `subscriptionId` or `type`.

Upgrade the [Function](azure-function.md) to collect disk ownership. Earlier versions left `managedBy` blank. Insights excludes disks from savings when ownership was not collected and compares ownership only between two snapshots that collected it. Other properties remain comparable. Paid plans include `WorkflowStandard`, `Premium0V3`, `PremiumMV3` and `PremiumMV4`.

The Function only collects resources for `Enabled` subscriptions. Other states, including `Warned` and `PastDue`, indicate missing coverage. They do not generate removals. When coverage resumes, resource history starts a new observation. The chart omits score deltas if the set of subscriptions changes, even when counts match. When a tenant ID is missing, Insights can display the active snapshot but cannot link it to older snapshots.

For real inventories the estimate uses [FinOps](finops.md) `ActualCost` for the preceding closed UTC calendar month. Charges and credits are netted per subscription, resource ID and currency, with a floor of zero. Missing amounts appear as “—” and are excluded. Currencies remain separate. The annual figure is twelve times the monthly estimate. Verify usage, backups and dependencies first; licenses, reservations and storage can continue to incur charges.

### Setup and rules

[Open the interactive demo](https://danieljsaldana.github.io/goliat-cloud-inventory/#insights) to explore twelve sample snapshots in the browser. Search for `vm-demo-004` in **Savings hub** and select its name to see when it stopped. In **Rules**, add `owner` to the required tags to see the overall score change from 93 to 49. Reload the page to clear the simulation.

After [local setup](../README.md#quick-start), run `npm run db:init`, then `npm run db:seed:history` and `npm run dev`. The seed creates twelve fictional snapshots and preserves an existing basic seed. It refuses production mode and non-demo data. Look up `vm-demo-001` to see its size history. Demo costs are fictional. Signed-in demo users can simulate rules on seeded data in the current tab. Use the same origin as `AUTH_URL`.

Only authorized Entra administrators can save shared rules. On upgrade, run `npm run db:init` between imports to create `insight_rules` and index existing inventory history. Until then the defaults remain available for analysis. Concurrent updates return `409`; refresh before editing again. Defaults require `environment` and `cost_center`, lowercase names with digits and hyphens, HTTPS for web apps and storage accounts, and disabled anonymous blob access and TLS 1.2 or higher for storage. Up to twelve tags, alternative naming policies and individual security checks can be configured.
