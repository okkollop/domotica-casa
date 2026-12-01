# Domótica casa

Panel web para controlar desde el móvil, la tablet o el ordenador las bombillas Yeelight, la calefacción Netatmo y las teles Samsung. Corre en un contenedor en el QNAP y se abre desde el navegador en `http://IP-DEL-QNAP:8099`. En el móvil puedes usar "Añadir a pantalla de inicio" y se abre como una app.

No tiene dependencias externas: solo Node.js 20 o superior.

## Probarlo sin tocar nada de casa

```bash
npm run demo
```

Abre `http://localhost:8099` y verás el panel con dispositivos simulados.

## Preparar cada marca

**Yeelight.** En la app Yeelight, entra en cada bombilla, ajustes y activa "Control LAN". Sin eso las bombillas no aceptan órdenes de la red local. El panel las descubre solas; si alguna no sale, pon su IP en `YEELIGHT_HOSTS` (mejor si le fijas la IP en el router). Los nombres y habitaciones se ponen desde el propio panel con el botón ⋯ de cada tarjeta.

**Netatmo.** Entra en https://dev.netatmo.com/apps con tu cuenta de Netatmo y crea una app. En la ficha de la app, en "Token generator", elige los permisos `read_thermostat` y `write_thermostat` y genera el token. Copia el client ID, el client secret y el refresh token en `.env`. El panel renueva el token solo y guarda el nuevo en `data/store.json`.

**Samsung.** Para probar rápido, crea un token personal en https://account.smartthings.com/tokens con permisos de dispositivos y ponlo en `SMARTTHINGS_TOKEN`. Ojo: Samsung hace que los tokens personales nuevos caduquen a las 24 horas, así que para dejarlo funcionando de forma permanente hay que crear una app OAuth con la CLI de SmartThings y rellenar `SMARTTHINGS_CLIENT_ID`, `SMARTTHINGS_CLIENT_SECRET` y `SMARTTHINGS_REFRESH_TOKEN`. Encender una tele que está totalmente apagada solo funciona si en la tele está activado "Encender con el móvil" o similar en los ajustes de red.

## Montarlo en el QNAP

1. Copia esta carpeta al QNAP (por ejemplo a `/share/Container/domotica-casa`).
2. Copia `.env.example` como `.env` y rellénalo.
3. En Container Station, crea una aplicación nueva pegando el contenido de `docker-compose.yml`, o por SSH desde la carpeta:

```bash
docker compose up -d --build
```

El contenedor usa la red del host porque el descubrimiento de las Yeelight funciona por multicast y no atraviesa la red interna de Docker.

## Seguridad

El panel no tiene usuario ni contraseña: está pensado para usarse dentro de la red de casa. No abras el puerto 8099 en el router. Para usarlo desde fuera, mejor una VPN (el QNAP trae QVPN, o Tailscale).

## Estructura

`src/server.js` une todas las marcas en una API (`/api/devices`) y sirve la web. Cada marca está en `src/providers/`, así que añadir otra (enchufes, persianas…) es crear un fichero nuevo con `list()` y `act()`. La web está en `public/` y no necesita compilación. Los tests se lanzan con `npm test`.
