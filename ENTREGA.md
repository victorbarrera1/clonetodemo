# Entrega: CloneToDemo 0.1.0

## Estado

Listo para revisar y publicar. Todo el trabajo es local: no hay repositorio en GitHub, nada en npm y ningún envío
de correo real. La publicación espera la autorización de victorbarrera1.

CloneToDemo inspecciona una plantilla Next.js que usa Resend y prepara un parche revisable que agrega
`npm run demo`: datos ficticios que se restauran en cada arranque, un adaptador de correo, un buzón local y un
bloqueo de red. El camino de producción no cambia.

## Comandos

```bash
npm ci
npm run build
npm test            # unitarias + integración
npm run test:mcp    # cliente MCP real por stdio
npm run test:e2e    # dos copias limpias con npm ci + prueba de producción
npm run demo        # fallo sin credenciales y arreglo; sale con 0 solo si detecta ambos

node dist/cli.js inspect ./examples/starter
node dist/cli.js plan ./examples/starter --out demo.patch
node dist/cli.js apply ./examples/starter --into ../demo-copy --patch demo.patch
node dist/cli.js check ../demo-copy --install
```

Herramientas MCP: `inspect_template` y `plan_demo` (`node dist/mcp.js`).

## Versiones usadas

Node 22.23.5, npm 10.9.9, Linux x86_64. TypeScript 5.9.3, Vitest 5.1.2, @modelcontextprotocol/sdk 1.32.2,
zod 4.6.7. Plantilla de ejemplo: Next.js 16.5.1, React 19.3.1, Resend 6.45.0.

## Resultados (ejecutados el 2026-12-15 en una copia limpia sacada del ZIP)

| Paso | Resultado |
| --- | --- |
| `npm ci` | 135 paquetes en 2 s |
| `npm run build` | sin errores |
| `npm test` | 8 archivos, 57 pruebas pasando |
| `npm run test:mcp` | 1 archivo, 7 pruebas pasando |
| `npm run test:e2e` | 3 pruebas pasando en 28 s |
| `npm run demo` | código de salida 0; primer arranque listo en 1,2 s |
| Llamada MCP manual | `initialize` responde `clonetodemo 0.1.0`; `inspect_template` devuelve `supported` |

Criterios de aceptación:

- Dos copias limpias, tras `npm ci`, envían una invitación ficticia que aparece en el buzón local, sin credenciales:
  cumplido (`test/e2e/acceptance.test.ts`, copia 1 en 12,7 s y copia 2 en 10,2 s con la instalación incluida).
- Al detener y reiniciar, los datos vuelven a ser los iniciales y la invitación anterior desaparece: cumplido.
- Una prueba de configuración confirma que el modo producción no carga el buzón falso: cumplido de dos formas,
  con el código generado compilado y con `next build` + `next start` usando `CLONETODEMO_DEMO=1`. En esa prueba
  Resend apunta a un servidor local falso; no hubo envíos reales.

## Evidencia

- `docs/evidence/demo-output.txt`: salida de `npm run demo`
- `docs/evidence/e2e-test.txt`: salida de `npm run test:e2e`
- `docs/evidence/mcp-protocol-test.txt`: salida de `npm run test:mcp`
- `docs/evidence/claude-code-mcp-list.txt`: Claude Code leyendo `.mcp.json`
- `docs/evidence/inspect-starter.txt`, `docs/evidence/plan-starter.txt`, `docs/evidence/starter-demo.patch`

## Compatibilidad por cliente

| Cliente | Versión | Sistema | Detecta herramientas | Llamada | Estado |
| --- | --- | --- | --- | --- | --- |
| Cliente del SDK de MCP (prueba de protocolo) | 1.32.2 | Linux x86_64 | sí, 2 herramientas | sí | verificado, solo protocolo |
| Claude Code | 2.1.347 | Linux x86_64 | lee `.mcp.json` y lista el servidor como "Pending approval" | no probada | pendiente |
| OpenAI Codex | no instalado | — | no probado | no probada | sin verificar |
| Cursor | no instalado | — | no probado | no probada | sin verificar |
| Google Antigravity | no instalado | — | no probado | no probada | sin verificar |

Configuraciones en `examples/clients/`. La prueba de protocolo demuestra el protocolo, no la compatibilidad con
un editor.

## Limitaciones

- Soporta un patrón: Next.js App Router con TypeScript, `new Resend(...)` en una línea a nivel de módulo,
  `emails.send` y datos en un archivo JSON indicado por una variable de entorno.
- `batch.send`, Nodemailer, SendGrid, SES, Stripe y bases SQL se informan como pendientes y no se parchean.
- `next dev` intenta revisar su versión en `registry.npmjs.org`; el guardia lo bloquea y lo registra.
- La CI está escrita pero no se ha ejecutado en GitHub, porque no hay repositorio remoto.
- La licencia MIT es una propuesta.

## Siguiente tarea

Probar una llamada real a `inspect_template` desde Claude Code, Codex, Cursor y Antigravity, y anotar versión,
sistema y captura en `examples/clients/README.md`.

## Para GitHub

- Descripción corta: "Turn a Next.js + Resend template into an offline demo with fake users and a local mailbox, as a reviewable patch. CLI + MCP server."
- Topics: `nextjs`, `resend`, `demo`, `developer-experience`, `mcp`, `mcp-server`, `local-first`, `email-testing`, `cli`, `typescript`
- Guion de la demo de 20 segundos: `docs/DEMO-VIDEO.md`
- Primera tarea para colaboradores: soportar `resend.batch.send()` en el buzón local (detalle en `CONTRIBUTING.md`).

## Para publicar (cuando lo autorices)

```bash
gh repo create victorbarrera1/clonetodemo --public --source . --remote origin
git push -u origin main develop
git push origin v0.1.0
```
