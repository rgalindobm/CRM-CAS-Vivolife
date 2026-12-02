import Link from "next/link";

// Página para direcciones que no existen (en español y con salida).
export default function NoEncontrada() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md rounded-xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
        <p className="text-sm font-semibold text-blue-700">Error 404</p>
        <h1 className="mt-1 text-xl font-bold text-slate-900">No encontramos esta página</h1>
        <p className="mt-2 text-sm text-slate-600">
          La dirección no existe o cambió. Vuelva a su cola de trabajo y siga desde el menú.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Ir a Inicio
        </Link>
      </div>
    </main>
  );
}
