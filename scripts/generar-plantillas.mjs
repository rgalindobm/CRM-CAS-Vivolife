// Genera los Excel de ejemplo para la carga de bases (datos ficticios).
//   node scripts/generar-plantillas.mjs
import ExcelJS from "exceljs";
import { mkdirSync } from "node:fs";

const DIR = new URL("../public/plantillas/", import.meta.url).pathname;
mkdirSync(DIR, { recursive: true });

const COLUMNAS = [
  ["ID suscripción", 18], ["Nombre", 30], ["Teléfono", 14], ["Teléfono 2", 14], ["Correo", 30],
  ["Plan", 18], ["Vencimiento", 14], ["Estado tarjeta", 16], ["Monto pendiente", 16], ["Asesor", 30],
];

const NOMBRES = ["María", "José", "Ana", "Luis", "Carmen", "Carlos", "Rosa", "Jorge", "Lucía", "Pedro", "Sofía", "Miguel", "Elena", "Mario", "Paola", "Héctor", "Gabriela", "Óscar", "Claudia", "Rafael"];
const APELLIDOS = ["García", "López", "Pérez", "Morales", "Hernández", "Castillo", "Ramírez", "Gómez", "Reyes", "Cruz", "Ortiz", "Méndez", "Flores", "Chávez", "Aguilar"];
const PLANES = ["Vivo Individual", "Vivo Familiar", "Vivo Seniors", "Vivo Kids"];
const TARJETAS = ["Con tarjeta", "Vencida", "Sin tarjeta"];

// Generador determinista para que el archivo sea siempre igual.
let semilla = 20261201;
const azar = (n) => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla % n; };

function filasEjemplo(cantidad) {
  const filas = [];
  for (let i = 1; i <= cantidad; i++) {
    const nombre = `${NOMBRES[azar(NOMBRES.length)]} ${APELLIDOS[azar(APELLIDOS.length)]} ${APELLIDOS[azar(APELLIDOS.length)]}`;
    const tel = `5555${String(1000 + i).padStart(4, "0")}`;
    const dia = String(1 + azar(28)).padStart(2, "0");
    filas.push([
      `EJ-${String(i).padStart(5, "0")}`, `${nombre} (ejemplo)`, tel, i % 6 === 0 ? `2222${String(1000 + i)}` : "",
      `ejemplo${i}@correo.test`, PLANES[azar(PLANES.length)], `${dia}/12/2026`, TARJETAS[azar(TARJETAS.length)],
      [150, 225, 300, 450, 1200][azar(5)], "",
    ]);
  }
  return filas;
}

async function escribir(nombre, filas) {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet("Base");
  hoja.columns = COLUMNAS.map(([header, width]) => ({ header, width }));
  hoja.getRow(1).font = { bold: true };
  hoja.views = [{ state: "frozen", ySplit: 1 }];
  hoja.getColumn(1).numFmt = "@";
  hoja.getColumn(3).numFmt = "@";
  hoja.getColumn(4).numFmt = "@";
  for (const f of filas) hoja.addRow(f);

  const ayuda = libro.addWorksheet("Instrucciones");
  ayuda.columns = [{ width: 24 }, { width: 90 }];
  [
    ["Columna", "Qué va"],
    ["ID suscripción", "Identificador único de la suscripción. Si no hay, se usa el teléfono para evitar duplicados."],
    ["Nombre", "Obligatorio."],
    ["Teléfono / Teléfono 2", "8 dígitos. Se acepta con +502, espacios o guiones."],
    ["Correo", "Opcional."],
    ["Plan", "Opcional."],
    ["Vencimiento", "Fecha dd/mm/aaaa."],
    ["Estado tarjeta", "Con tarjeta, Vencida o Sin tarjeta."],
    ["Monto pendiente", "En quetzales, solo el número."],
    ["Asesor", "Opcional: correo @mibluemedical.com del asesor para asignar el contacto al cargarlo."],
    ["Otras columnas", "Puede agregar columnas con el nombre de los campos extra de la campaña."],
    ["Importante", "Nunca incluya números de tarjeta. El CRM no los guarda."],
  ].forEach((f) => ayuda.addRow(f));
  ayuda.getRow(1).font = { bold: true };
  await libro.xlsx.writeFile(`${DIR}${nombre}`);
  console.log("ok", nombre, filas.length, "filas");
}

const ejemplo = filasEjemplo(25);
// Para probar la validación: una fila duplicada y una fila sin nombre.
ejemplo.push([...ejemplo[0]]);
ejemplo.push(["EJ-99999", "", "55559999", "", "", "", "", "", "", ""]);

await escribir("ejemplo-base.xlsx", ejemplo);
await escribir("plantilla-base.xlsx", []);
