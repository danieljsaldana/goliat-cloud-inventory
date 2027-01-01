# CI, contribuciones y mantenimiento

## Cuándo se ejecuta cada comprobación

[`dashboard-check.yml`](workflows/dashboard-check.yml) se ejecuta en pull requests a `main`,
en pushes a `main` y manualmente. No se ejecuta además en cada push a una rama de contribución:
la pull request ya cubre ese cambio y evita duplicar ejecuciones.

El job `changes` compara los commits completos, no solo el último commit de la pull request.
Los renombrados se consideran eliminación y adición, para validar ambos lados.
[`ci-changes.mjs`](../scripts/ci-changes.mjs) selecciona los jobs y tiene pruebas sin dependencias.
Si el diff falla, la CI falla: no se omiten pruebas silenciosamente.

| Cambio                                                        | Comprobaciones                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Solo Markdown, texto o plantillas de issues                   | Selector y formato; sin PostgreSQL, build, navegador ni CodeQL                     |
| Panel, backend o pruebas del panel                            | Formato, lint, unitarias, PostgreSQL 17, build de Next.js, Playwright y CodeQL     |
| Function                                                      | Formato, lint, pruebas en Node 22, contrato compartido, paquete y CodeQL           |
| Portada estática                                              | Formato, lint y pruebas de la web con Chromium; CodeQL si cambia JavaScript o HTML |
| IaC o scripts de despliegue                                   | Formato, lint, compilación Bicep y pruebas de scripts con CLI Azure ficticia       |
| Contrato de inventario o datos compartidos con la demo        | Se validan también sus consumidores: panel, Function o web estática                |
| Workflows, dependencias raíz, scripts o rutas no clasificadas | Todas las suites, por precaución                                                   |
| Lanzamiento manual                                            | Todas las suites                                                                   |

El job `quality` siempre comprueba formato. Solo ejecuta lint si hay cambios que requieren suites de código.
Utiliza las dependencias fijadas por el lockfile, también en las contribuciones de documentación.

## Check obligatorio

`main` exige una pull request y el check **CI**, vinculado a GitHub Actions.
Este check siempre se publica, incluso si solo cambia documentación.
Agrega los resultados de `changes`, `quality`, `tests`, `functions`, `site`, `iac` y `codeql`:
un fallo o cancelación bloquea la integración; una suite no aplicable puede omitirse.
No se ponen filtros `paths` en el workflow obligatorio, porque dejarían pull requests esperando un check inexistente.

La rama debe estar actualizada antes de fusionar y las conversaciones deben estar resueltas.
Se bloquean force pushes y borrados, también para administradores.
No se exige aprobación de otra persona, para permitir el mantenimiento por un único autor.
Las ramas fusionadas se eliminan automáticamente.

## Contribuciones externas

- Se usa `pull_request`, nunca `pull_request_target` para ejecutar código de contribuciones.
- El token tiene lectura por defecto; no se pasan secretos ni credenciales de Azure.
- Los checkouts no conservan credenciales de Git.
- Las ejecuciones de colaboradores externos requieren aprobación del mantenedor.
- Antes de aprobar, revisa especialmente cambios en workflows, dependencias y scripts de instalación.
- Las PR de Dependabot requieren un único commit firmado, CI correcta y permiso de GitHub para integrar esa revisión en `main`. Solo se fusionan parches y versiones menores. Si falta `update-type`, se compara cada `package-lock.json` modificado con el de `main`. Los cambios ambiguos se dejan para revisión. Usa `no-automerge` para bloquear una PR o `DEPENDABOT_AUTO_MERGE=false` para pausar todas las fusiones.
- Las ejecuciones anteriores de una misma pull request se cancelan al recibir nuevos commits.
- Los pushes a `main` tienen grupos por commit: un cambio de documentación no cancela ni sustituye una publicación pendiente.

## Pruebas y diagnósticos

Todos los jobs Linux usan `ubuntu-24.04`, también CodeQL y Pages. No se usa `ubuntu-latest`:
así una migración automática de la imagen a otra versión mayor no cambia el entorno sin validación.
La imagen de Ubuntu 24.04 sigue recibiendo actualizaciones del proveedor.

El panel usa Node 24, PostgreSQL 17 temporal y datos ficticios.
Las pruebas e2e compilan y arrancan Next.js en el puerto 4100.
Los datos viven en esquemas aislados que se eliminan al terminar.
La Function usa Node 22, igual que su entorno Azure.
El contrato se prueba entre el productor, el catálogo de columnas y el normalizador del panel.
Los cambios en `functions/src/inventory/` ejecutan también las pruebas del historial en PostgreSQL
y las de la portada. Las pruebas del panel usan los datos de `functions/tests/fixture.mjs`,
por lo que también se ejecutan si cambia ese archivo.
La web estática se prueba con `npm run test:site`, sin base de datos.

El job IaC comprueba que PowerShell está disponible, compila todos los Bicep sin login y prueba
los scripts de despliegue y empaquetado con una CLI ficticia. No crea ni destruye recursos reales.
No se despliega infraestructura automáticamente desde una pull request.

Los fallos de navegador publican diagnósticos con retención de siete días.
No hay reintentos automáticos que oculten fallos.

## CodeQL y dependencias

[`codeql.yml`](workflows/codeql.yml) es reutilizable desde CI: se llama solo cuando corresponde.
Además se ejecuta semanalmente y bajo demanda, aunque no haya cambios, para detectar avisos nuevos.
Solo el job de análisis tiene `security-events: write`.
Los resultados aparecen en **Security → Code scanning**; un análisis correcto no garantiza la ausencia de vulnerabilidades.

[`dependabot.yml`](dependabot.yml) propone actualizaciones semanales de npm (web y Function)
y GitHub Actions. Agrupa actualizaciones compatibles; los cambios mayores quedan separados.
Las alertas de dependencias, actualizaciones de seguridad e informes privados están habilitados.

## Publicación de GitHub Pages

[`pages.yml`](workflows/pages.yml) solo es reutilizable desde CI; no tiene un lanzamiento manual que evite las comprobaciones.
CI lo llama desde `main`, después del check **CI** correcto.
Una pull request, incluso de una rama del propio repositorio, nunca despliega.
Para publicar manualmente, lanza **Goliat - CI** en `main`: ejecutará primero todas las suites.

Pages comprueba que el commit sigue siendo el último de `main` antes de publicar.
La publicación ligera se solicita también tras cambios de documentación: así un commit posterior
sin cambios de web no deja sin publicar una modificación de web anterior.
Las suites pesadas siguen dependiendo solo de los archivos afectados.
La condición de publicación se evalúa incluso con suites omitidas, pero exige que **CI**
haya terminado correctamente. Un fallo o una cancelación nunca autoriza el despliegue.

El workflow prepara `site/` con los diagramas Archify, la imagen social y los datos ficticios.
No publica configuraciones locales, el backend ni el resto de `docs/`.
Usa el entorno `github-pages` (solo `main`) y OIDC, sin secretos añadidos.
Solo el job de despliegue recibe `pages: write` e `id-token: write`.
La aplicación Next.js no se despliega en Pages.

### Entornos de GitHub y registro de despliegues

`github-pages` registra la publicación de la web y su URL en **Deployments**.
El job que prepara una release en borrador usa el entorno `release` con `deployment: false`:
conserva las restricciones de rama y los revisores configurados, pero no crea un despliegue.
Las notas de versión y las versiones publicadas se consultan en **Releases**.
El contador de despliegues refleja el historial de publicaciones de cada repositorio;
no debe coincidir con el número de releases ni con el de otro producto.

Configura `github-pages` y `release` para admitir únicamente la rama `main`.
Los revisores son opcionales según tu equipo; las reglas de protección mediante GitHub Apps
no son compatibles con `deployment: false`, porque necesitan un objeto de despliegue.
En un fork, estos ajustes se configuran en **Settings → Environments**;
los workflows no aplican automáticamente las políticas del repositorio original.

## Proceso del mantenedor

### Resumen de cada CI

El job **CI** escribe un resumen en la pestaña **Summary** de la ejecución mediante
`GITHUB_STEP_SUMMARY`: alcance del diff, comprobaciones correctas, fallidas, canceladas u omitidas
y enlace a los jobs, logs y diagnósticos disponibles.
El resumen se escribe también si fallan las suites; no convierte una omisión en una prueba superada.
La publicación de Pages se comprueba por separado en su job posterior.

### Preparar notas de versión

En **Actions → Goliat - Release notes → Run workflow**, selecciona `main` e indica:

- `tag`: nueva versión estable sin etiqueta existente, por ejemplo `v1.0.1`.
- `previous_tag`: opcional, por ejemplo `v1.0.0`; vacío deja que GitHub elija.
- `create_draft`: desactivado genera solo una vista previa; activado crea además una release en borrador.

El flujo exige una ejecución de CI correcta para ese commit de `main`.
Las notas aparecen en **Summary** y como artefacto `release-notes`, con retención de 30 días.
Se generan desde las PR integradas usando [release.yml](release.yml), agrupadas por etiquetas:
`dependencies`, `bug`, `enhancement`/`accessibility`, `documentation` y otros cambios.
Añade las etiquetas adecuadas antes de preparar la versión; las PR sin clasificar no se pierden.

No se publica una release automáticamente ni se cambia la versión de los paquetes.
Revisa el borrador y publícalo manualmente en **Releases** cuando corresponda.
Repetir la creación de un borrador para una versión ya existente falla explícitamente, sin sobrescribirla.
El flujo solo se ejecuta manualmente en `main`. Sus jobs de notas y borrador tienen `contents: write`,
necesario para las APIs de releases; la CI de contribuciones conserva sus permisos restringidos.

1. Revisa el diff, los requisitos de instalación y que no haya información sensible.
2. Autoriza la ejecución externa si corresponde.
3. Espera al check **CI**; revisa los jobs omitidos y los avisos de CodeQL y Dependabot.
4. Resuelve comentarios y fusiona la pull request actualizada.
5. Si cambió la web, comprueba el despliegue posterior a `main`.
6. Para una versión, crea una release desde un commit de `main` con CI correcta. No publiques desde una pull request.

Consulta [CONTRIBUTING.md](../CONTRIBUTING.md) y [SECURITY.md](../SECURITY.md).

## Daily public GitHub stars

`stars.yml` refreshes the public counter daily at 06:17 UTC, with manual dispatch available. It runs only the standard-library Python publisher and its unit tests, then writes `stars.json` on the data-only `github-stats` branch. It never changes `main`, builds the application or website, or deploys Pages. The job uses the short-lived `GITHUB_TOKEN` with contents-write permission; the browser receives no token. The dedicated branch contains one public JSON file and has independent Git history.

The visible website revalidates that snapshot on load, focus, visibility changes, browser-history restoration and every minute while visible. These refreshes bypass the session cache and use `cache: no-store` plus a URL key that changes each minute to avoid stale browser or CDN copies. Concurrent refreshes share one request; the packaged snapshot also has a four-second timeout so it cannot block subsequent refreshes. A dated value is replaced only by an equally recent or newer verified source, including legitimate decreases to zero.

If scheduled data is missing, invalid or older than 48 hours, the page can use the anonymous GitHub API or retain the dated fallback in `site/assets/github-stars.json`. API metadata is cached for 15 minutes, or 5 minutes after failure, to limit anonymous API calls. Unavailable data is never replaced with a fabricated count. Use **Actions → Refresh public GitHub stars → Run workflow** to update sooner or retry a delayed schedule. The displayed number reflects the last successful data workflow, rather than a live stream of star events. Forks must update the repository link and enable their own workflow. GitHub may delay scheduled jobs or disable them after prolonged inactivity.

Las estrellas se actualizan a diario sin compilar ni desplegar la web. Solo se publica un JSON con el repositorio, el número real y la fecha de consulta; no contiene credenciales. El contador conserva una copia fechada si hay un fallo y muestra la fecha de comprobación en el tooltip.

La página revalida el JSON al abrirse, recuperar el foco o la visibilidad, volver del historial y cada minuto mientras está visible. Evita la caché de sesión y las copias antiguas de la CDN; las consultas simultáneas comparten petición y la copia local tiene un límite de espera de cuatro segundos. El número refleja la última ejecución correcta del workflow de datos. Tras publicar una corrección de la web, recarga una vez las pestañas que ya estaban abiertas para recibir el nuevo código.

The `github-stats` branch is a data store for the counter, not the GitHub Pages deployment source.
The refresh runs from `main` on `ubuntu-24.04`; the published website reads the JSON directly.
Keep the branch for this mechanism: deleting it without changing the workflow makes the next
refresh recreate it. A daily Pages build could replace it by fetching and embedding the count
during the build, but the current design updates the data independently of website deployments.

La rama `github-stats` guarda los datos del contador, no el despliegue de Pages. El refresco se
ejecuta desde `main` en `ubuntu-24.04` y la web consulta directamente su JSON. Si se borra la rama
sin cambiar el workflow, la siguiente ejecución la vuelve a crear. Una build diaria permitiría
prescindir de ella si incorporase las estrellas a los archivos generados; actualmente el contador
se actualiza sin compilar ni desplegar la página.
