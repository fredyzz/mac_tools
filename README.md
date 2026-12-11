# mac_tools

Herramientas de terminal para manejar archivos `.env` en macOS. Están escritas en Node.js, sin dependencias, y nunca imprimen los valores de las variables: solo sus nombres.

## Herramientas

### envclean

Limpia archivos `.env` para importarlos en 1Password Environments. Genera una copia `*_clean.env` (por defecto en `~/Desktop`) y no modifica nunca el original.

- quita comentarios, líneas vacías, `export`, BOM y saltos de línea de Windows
- quita espacios alrededor del `=` y pone comillas a los valores con espacios
- si un nombre se repite, conserva el último valor
- avisa si git no ignora las copias generadas

### envpush

Sube variables elegidas de un `.env` local a Vercel. Con menús eliges el archivo, las variables y los entornos (`production`, `preview`, `development`), y pide confirmación antes de subir. Los valores se pasan a `vercel env add` por stdin.

Requiere el CLI de Vercel (`npm i -g vercel`) y correrlo dentro de una carpeta enlazada con `vercel link`.

## Instalación

Requiere Node.js.

```sh
git clone git@github.com:fredyzz/mac_tools.git
cd mac_tools
./install.sh
```

`install.sh` crea symlinks en `~/.local/bin` (`envclean` y `envpush`), los hace ejecutables y avisa si `~/.local/bin` no está en el `PATH`. Como son symlinks, un `git pull` basta para actualizar.

## Comandos principales

### envclean

```sh
envclean                 # busca .env en la carpeta actual y permite elegir varios
envclean <archivo>...    # limpia los archivos indicados, sin menú
envclean --purge         # borra los *_clean.env del Escritorio
envclean --purge --here  # borra los *_clean.env de la carpeta actual y sus subcarpetas
```

| Opción        | Qué hace                                                   |
| ------------- | ---------------------------------------------------------- |
| `--here`      | Guarda la copia junto al original (por defecto: `~/Desktop`) |
| `--out <dir>` | Guarda las copias en otra carpeta                          |
| `--quote-all` | Pone comillas a todos los valores, no solo a los que tienen espacios |
| `-h, --help`  | Muestra la ayuda                                           |

### envpush

```sh
envpush              # elige archivo, variables y entornos con menús
envpush <archivo>    # usa ese archivo y pasa directo a elegir variables
```

| Opción           | Qué hace                                                        |
| ---------------- | --------------------------------------------------------------- |
| `--no-overwrite` | No pisa las variables que ya existan en Vercel (falla en esas)  |
| `-h, --help`     | Muestra la ayuda                                                |

En Vercel, las variables quedan como Secret en `production` y `preview`, y como Config en `development`.
