# CloneToDemo

**Convierte una plantilla Next.js + Resend en una demo local con usuarios ficticios y un buzón de prueba, mediante un parche que revisas antes de aplicarlo.**

[English](README.md) · [Arquitectura](docs/ARCHITECTURE.md) · [Patrones soportados](docs/SUPPORTED-PATTERNS.md) · [CLI](docs/CLI.md) · [Hoja de ruta](docs/ROADMAP.md)

![demo de clonetodemo en la terminal](docs/demo.gif)

Una plantilla SaaS recién clonada casi nunca funciona sola: el flujo de invitaciones llama a Resend, Resend pide
una API key, y quien prueba la demo ve un error 500 o termina mandando correos a personas reales. CloneToDemo lee
la plantilla, encuentra dónde se crea el cliente de correo y escribe un parche revisable que agrega `npm run demo`:
datos ficticios que se restauran en cada arranque, un buzón local dentro del mismo proceso y un guardia de red que
mantiene la demo sin conexión. El código de producción queda igual.

```
$ npm run demo
1. Copy A, unpatched, offline, no RESEND_API_KEY: invite new.hire@example.test
   ✓ expected failure: POST /api/invitations → 500; server log: Missing API key. ...
2. Copy B, patched by CloneToDemo: clonetodemo apply examples/starter --into <copy>
   ✓ POST /api/invitations answered 200
   ✓ GET /api/demo/mailbox lists the invitation
   ✓ after restart the data equals demo/seed.json again
   ✓ after restart the earlier invitation is gone
   blocked outgoing connections: registry.npmjs.org:443 (no real email can leave)
Result: the failure without credentials and the working local demo were both detected.
```

Salida completa y real en [docs/evidence/demo-output.txt](docs/evidence/demo-output.txt). El intento bloqueado a
`registry.npmjs.org` es la revisión de versión de `next dev`; la app no lo necesita.

## Instalación

Requiere Node.js 22.12 o superior y npm.

```bash
git clone https://github.com/victorbarrera1/clonetodemo.git
cd clonetodemo
npm ci
npm run build
npm link        # opcional: deja `clonetodemo` y `clonetodemo-mcp` en el PATH
```

Todavía no está publicado en npm.

## Uso

```bash
clonetodemo inspect ./examples/starter                  # qué está soportado y qué falta
clonetodemo plan ./examples/starter --out demo.patch     # el parche para revisar
clonetodemo apply ./examples/starter --into ../demo-copy --patch demo.patch
cd ../demo-copy && npm ci                                # el único paso que descarga
npm run demo                                             # http://127.0.0.1:3000/demo/mailbox
clonetodemo check ../demo-copy                           # prueba automática de invitación, buzón y reinicio
```

Todos los comandos aceptan `--json` (esquema versionado `"schemaVersion": "1"`). Códigos de salida: `0` bien,
`1` la comprobación falló, `2` error de uso, `3` plantilla no soportada, `4` soportada con adaptaciones pendientes,
`5` error de archivos.

Para detener la demo: `Ctrl+C`. Para restaurar los datos sin arrancar: `npm run demo:reset`. Cada arranque deja
`.demo/data.json` igual a `demo/seed.json` y vacía `.demo/mailbox/`.

## Servidor MCP

`clonetodemo-mcp` es un servidor local por stdio con dos herramientas de solo lectura, `inspect_template` y
`plan_demo`, que usan el mismo motor que la CLI. Escribe sus registros en stderr y no crea archivos. Las
configuraciones para Claude Code, Codex, Cursor y Antigravity están en [examples/clients/](examples/clients/README.md).

Compatibilidad: el protocolo está verificado con el cliente oficial del SDK de MCP. Claude Code 2.1.347 lee
`.mcp.json` y lista el servidor, pero aún no se probó una llamada desde Claude Code. Codex, Cursor y Antigravity
están **sin verificar**.

## Diferencia con otras herramientas

Mailpit, MailDev o resend-box capturan correos, pero son servicios aparte: otro proceso, una key falsa, una URL
base cambiada y nada que restaure los datos. `emulate` de Vercel (evaluado, ver
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)) emula bien la API de Resend, pero es otro servidor en su propio puerto
y sigue en 0.x. CloneToDemo entrega un **parche** legible, un buzón **dentro del proceso**, datos que se **restauran**
en cada arranque, un **bloqueo de red** con registro y el **camino de producción intacto**, comprobado con
`next build` + `next start`.

## Limitación

La versión 0.1 soporta un patrón: Next.js con App Router y TypeScript, Resend creado con `new Resend(...)` a nivel
de módulo, `emails.send`, y datos en un archivo JSON indicado por una variable de entorno. Otros proveedores,
`batch.send` y bases SQL se informan como pendientes y no se parchean.

## Desarrollo

```bash
npm ci && npm run build
npm test            # unitarias + integración (57 pruebas)
npm run test:mcp    # cliente MCP por stdio (7 pruebas)
npm run test:e2e    # dos copias limpias con npm ci y la prueba de producción (3 pruebas, ~30 s)
npm run demo
```

Ver [CONTRIBUTING.md](CONTRIBUTING.md). Licencia MIT (propuesta), © victorbarrera1.
