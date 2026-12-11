# mac_tools

Herramientas de terminal para gestionar archivos `.env` entre mis Macs, 1Password y Vercel.

| Herramienta | Qué hace |
|---|---|
| `envclean` | Limpia un `.env` para que 1Password Environments lo importe sin fallar |
| `envpush` | Sube variables elegidas de un `.env` local a un proyecto de Vercel |

Son scripts de Node en un solo archivo, sin dependencias. Ninguno muestra valores en pantalla: solo nombres de variables.

## Requisitos

- macOS con Node 18 o superior
- `~/.local/bin` en el `PATH`
- Para `envpush`: la CLI de Vercel (`npm i -g vercel`) con sesión iniciada (`vercel login`)

## Instalación

```bash
git clone git@github.com:fredyzz/mac_tools.git ~/projects/tools/mac_tools
~/projects/tools/mac_tools/install.sh
```

`install.sh` crea enlaces simbólicos en `~/.local/bin` (`envclean` y `envpush`) que apuntan a los archivos del repo. Si ya había un archivo distinto con ese nombre, lo guarda como `.bak.<fecha>`. Avisa si falta Node o si `~/.local/bin` no está en el `PATH`.

Para actualizar no hace falta reinstalar:

```bash
git -C ~/projects/tools/mac_tools pull
```

## Flujo completo

```
.env del proyecto ──envclean──▶ ~/Desktop/*_clean.env ──importar──▶ 1Password Environment
                                                                          │
                                                                    montar .env
                                                                          ▼
                              Vercel ◀──envpush── .env montado en el proyecto
```

1. `envclean` genera una copia limpia en el Escritorio.
2. En 1Password: **Developer → Environments → (entorno) → Import .env file**, y se elige esa copia.
3. `envclean --purge` borra la copia.
4. En 1Password: **Connect → Local .env file → Mount .env file** en la carpeta del proyecto.
5. Cuando haya que actualizar Vercel, `envpush` lee el `.env` montado y sube lo elegido.

1Password es la fuente de verdad. Vercel no se sincroniza solo: cada cambio se sube con `envpush` y aplica a partir del siguiente despliegue.

---

## envclean

### Para qué sirve

El importador de 1Password falla sin dar error cuando el `.env` tiene valores con espacios sin comillas (por ejemplo `EMAIL_FROM=Nombre <correo@dominio>`). Tampoco importa archivos desde la carpeta del proyecto cuando ahí hay un `.env` montado. `envclean` resuelve las dos cosas: corrige el formato y deja la copia en el Escritorio.

### Uso

```bash
cd ~/projects/mi-proyecto
envclean
```

Busca archivos `.env`, `.env.*` y `*.env` en la carpeta actual y hasta 6 niveles de subcarpetas (ignora `node_modules`, `.git`, `.next`, `dist` y similares) y abre un menú:

| Tecla | Acción |
|---|---|
| `↑` `↓` | Mover |
| `espacio` | Marcar o desmarcar |
| `a` | Marcar todos |
| `enter` | Confirmar |
| `q` | Salir sin hacer nada |

Los `.env` montados por 1Password aparecen en la lista pero no se pueden seleccionar.

### Comandos

```bash
envclean                          # menú con selección múltiple
envclean apps/es/.env.production  # limpia ese archivo, sin menú
envclean --quote-all              # pone comillas a todos los valores
envclean --here                   # deja la copia junto al original
envclean --out <carpeta>          # deja las copias en otra carpeta
envclean --purge                  # borra los *_clean.env del Escritorio
envclean --purge --here           # borra los *_clean.env de la carpeta actual y subcarpetas
```

### Qué cambia en la copia

- Quita comentarios, líneas vacías y el prefijo `export`.
- Quita el BOM y los saltos de línea de Windows.
- Quita espacios alrededor del `=`.
- Pone comillas a los valores con espacios.
- Si un nombre se repite, conserva el último valor.

El original no se modifica nunca. La copia se crea con permisos `600`.

### Nombre de la copia

Carpeta + nombre original sin el punto inicial + `_clean.env`:

| Original | Copia |
|---|---|
| `apps/es/.env.production` | `es_env_production_clean.env` |
| `apps/es/.env` | `es_env_clean.env` |
| `.env.local` (en `mi-proyecto/`) | `mi-proyecto_env_local_clean.env` |

### Avisos que hay que revisar a mano

| Aviso | Qué significa |
|---|---|
| `duplicadas` | La variable aparecía más de una vez; quedó el último valor |
| `líneas descartadas` | Líneas que no tienen forma `NOMBRE=valor` |
| `posible valor multilínea` | Comilla sin cerrar: solo se conservó la primera línea. Cargar ese valor a mano en 1Password |
| `posible comentario al final de la línea` | `CLAVE=valor # nota`: el comentario quedó dentro del valor |
| `git NO ignora estas copias` | Solo con `--here`: agregar `*_clean.env` al `.gitignore` |

---

## envpush

### Para qué sirve

La CLI de Vercel sube las variables de una en una (`vercel env add`). `envpush` permite elegir varias variables y varios entornos y las sube en un solo paso.

### Uso

Desde la carpeta enlazada con `vercel link` (en un monorepo, la carpeta de la app):

```bash
cd ~/projects/mi-proyecto/apps/es
envpush
```

Tres menús seguidos:

1. **Archivo**: de qué `.env` leer. Acepta el `.env` montado por 1Password (pide autorizar la lectura en la app).
2. **Variables**: cuáles subir. Selección múltiple, solo se ven los nombres.
3. **Entornos**: `production`, `preview`, `development`. Selección múltiple.

Después muestra un resumen (proyecto, archivo, variables, entornos) y hay que escribir `subir` para confirmar.

### Comandos

```bash
envpush                    # flujo completo con menús
envpush .env.production    # usa ese archivo y salta el primer menú
envpush --no-overwrite     # no pisa las variables que ya existan
```

### Comportamiento

- **Valores**: se pasan a `vercel env add` por la entrada estándar, no como argumentos, así que no quedan en el historial ni en la lista de procesos. Las comillas del archivo se quitan antes de subir.
- **Tipo de variable**: lo decide Vercel. Secret en `production` y `preview`; Config en `development`.
- **Si la variable ya existe**: se sobrescribe, salvo con `--no-overwrite`.
- **Variables sin valor**: no se ofrecen en el menú.
- **Carpeta sin enlazar**: se detiene y pide correr `vercel link`.

### Después de subir

```bash
vercel env list --environment production   # comprobar
vercel --prod                              # o redesplegar desde el panel
```

Los despliegues existentes conservan los valores anteriores hasta el siguiente despliegue. Los valores Secret no se pueden volver a leer desde Vercel.

---

## Seguridad

- Los archivos `*_clean.env` contienen secretos en texto plano. Borrarlos con `envclean --purge` en cuanto se importen.
- El `.gitignore` de este repo ignora `.env`, `.env.*` y `*.env`. En los proyectos, comprobar que también se ignoran.
- Un `.env` montado por 1Password es legible por cualquier proceso del usuario mientras la app esté desbloqueada. Para producción, desactivar el montaje cuando no se use.
- `envpush` con `production` sobrescribe valores reales: revisar el nombre del proyecto en el resumen antes de confirmar.

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| `command not found: envclean` | Falta `~/.local/bin` en el `PATH`: `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc` |
| 1Password no importa la copia | Importar con el botón **Import .env file** desde el Escritorio, no desde la carpeta del proyecto |
| El editor da error al abrir el `.env` montado | Es una tubería, no un archivo: los valores se editan en 1Password |
| `envpush`: "no está enlazada a un proyecto de Vercel" | Correr `vercel link` en esa carpeta |
| `envpush`: "No se pudo leer el .env montado" | Desbloquear 1Password y autorizar el aviso |
| `git push` rechazado con `GH007` | El correo de git debe ser el `noreply` de GitHub: `git config --global user.email "<id>+<usuario>@users.noreply.github.com"` |
