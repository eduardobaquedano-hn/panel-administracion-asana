# Auditoría de accesos y administración de proyectos en Asana

[English](README.md)

**Panel en Google Apps Script para inventariar un espacio de Asana, revisar sus membresías directas y comprobar los cambios de administración mediante la API.**

## El problema venía de un traspaso

Entre 2015 y 2021, otra empresa administró el espacio de Asana del Proyecto de Modernización Delegada. En 2022, Inversiones y Servicios Megaplatinum S. de R.L. (INSEMEP) asumió la operación del proyecto. Durante mi etapa como Director Técnico de INSEMEP, mis responsabilidades incluían tanto la tecnología como la operación. El problema del traspaso afectaba a ambas: faltaba un inventario que permitiera saber qué proyectos seguían activos, quién los administraba y qué acceso conservaba cada cuenta.

En 2025, la auditoría del espacio pasó a ser una prioridad operativa. El plan Enterprise y una cuenta de servicio ofrecían una vía para consultar los recursos mediante la API. Para entonces, el espacio había acumulado **cerca de 800 proyectos en casi diez años**. Durante la reorganización operativa, el equipo pasó a trabajar con **alrededor de 100 proyectos**, agrupados en portafolios por departamento y estrategia. Se archivaron proyectos y portafolios antiguos y se reorganizaron equipos. También se aprovecharon reglas, campos personalizados y *multihoming* para coordinar trabajo entre áreas.

Ese contexto explica qué quise resolver con mi panel experimental: contar con un inventario que se pudiera volver a consultar y una forma de demostrar qué acceso tenía una cuenta antes y después de una intervención. Las cifras anteriores corresponden a la reorganización del espacio. La demo reproduce el mecanismo de auditoría con un espacio ficticio.

## Qué comprueba el panel

Una consulta inventaría equipos, proyectos, portafolios o usuarios y guarda el resultado en Sheets. En los recursos correspondientes se pueden revisar miembros directos, administradores y cuentas invitadas. El historial conserva el filtro utilizado y cuántos recursos quedaron conformes, pendientes o con error.

La parte que más me interesaba era **verificar una asignación**. Si la cuenta responsable necesita administrar un proyecto, el panel consulta primero su membresía, solicita el cambio cuando hace falta y vuelve a leer el rol. Para convertir a otros administradores en editores, comprueba antes que la cuenta designada conserve el control del recurso. Los roles de equipo se revisan manualmente.

El trabajo puede continuar entre ejecuciones de Apps Script: guarda la fase y el recurso en curso. Si Asana pide esperar por límite de solicitudes, el panel registra cuándo puede reanudar.

![Historial de una consulta y la posterior asignación de administrador en el espacio ficticio](docs/preview.png)

## Reproduce una auditoría

Ejecuta `node local.cjs` con Node.js 22 o posterior, o abre `INICIAR.cmd` en Windows. El recorrido local funciona con membresías ficticias.

1. Pulsa **Consultar proyectos** con el filtro **Vigentes**. El historial registra un proyecto procesado y **un pendiente**.
2. Pulsa **Abrir hoja de resultados** y revisa quién tiene el rol de administrador en ese proyecto.
3. Pulsa **Asignar administrador en proyectos** y repite la consulta. El historial conserva la primera ejecución y la comprobación posterior con **cero pendientes**.

**Desarrollo y alcance.** Desarrollé el panel experimental por mi cuenta con asistencia de Codex. Las diez acciones se probaron contra el servicio local. La integración nativa utiliza propiedades privadas para la credencial, la cuenta destinataria, el espacio, el portafolio y el libro de resultados. Al conectarla a Asana, las acciones administrativas sí modifican el espacio configurado.

<details>
<summary>Conectar un espacio de pruebas de Asana</summary>

Copia los archivos de `apps-script/` a un proyecto privado de Apps Script, conservando el nombre del HTML y el manifiesto. Configura estas propiedades del script:

| Propiedad | Uso |
| --- | --- |
| `ASANA_WORKSPACE_ID` | Espacio que se va a inventariar |
| `ASANA_TARGET_EMAIL` | Cuenta cuyo acceso se revisa |
| `ASANA_PORTFOLIO_ID` | Portafolio destino de la consolidación |
| `SHEET_ID` | Libro de resultados |
| `ASANA_PAT` | Credencial privada de la integración |

Ejecuta `instalarPanel()` como propietario y despliega con acceso **Solo yo**. En este modo, las acciones administrativas modifican membresías y portafolios reales del espacio configurado. Verifica permisos y resultados en un espacio de pruebas antes de cualquier uso operativo.

</details>
