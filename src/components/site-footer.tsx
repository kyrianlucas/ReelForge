import Link from "next/link";

const links = [
  ["/terms", "Terms"],
  ["/privacy", "Privacy"],
  ["/refunds", "Refunds"],
  ["/contact", "Contact"],
] as const;

export function SiteFooter() {
  return (
    <footer className="flex flex-wrap items-center justify-between gap-x-10 gap-y-2 border-t border-seam px-5 py-5 text-dim sm:px-10">
      <p>ReelForge. Everything made here is made with AI.</p>
      <nav aria-label="Legal and contact" className="-mx-3 flex flex-wrap">
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="button-quiet !px-3 hover:text-screen">
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}