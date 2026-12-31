import type { Metadata } from 'next';
import Link from 'next/link';
import Reveal from '@/components/landing/Reveal';
import TiltCard from '@/components/landing/TiltCard';
import HeroCompare from '@/components/landing/HeroCompare';
import { NavActions, SessionLink } from '@/components/landing/SessionLink';
import LandingTools from '@/components/landing/LandingTools';
import StepsDemo from '@/components/landing/StepsDemo';
import Faq, { type FaqItem } from '@/components/landing/Faq';
import {
  ArrowRightIcon, BoltIcon, CameraIcon, CheckIcon, FileIcon, FileLinesIcon, LockIcon,
  PlayIcon, ShieldCheckIcon, ShieldIcon, UploadIcon, UsersIcon, ViewfinderIcon,
} from '@/components/landing/icons';

export const metadata: Metadata = {
  title: 'ECamScanner — Scan Dokumen Jadi PDF Tajam, Tanpa Watermark & 100% Gratis',
  description:
    'Scan dokumen langsung dari browser atau upload multi-file JPG/PNG. Export ke PDF tajam tanpa watermark, tanpa login, dan 100% gratis.',
};

const FAQ_ITEMS: FaqItem[] = [
  {
    q: 'Apakah ECamScanner benar-benar 100% gratis?',
    a: 'Ya, ECamScanner 100% gratis digunakan tanpa biaya langganan tersembunyi, tanpa batasan jumlah scan harian, dan tidak memerlukan registrasi akun.',
  },
  {
    q: 'Apakah hasil PDF akan memiliki watermark?',
    a: 'Tidak ada watermark sama sekali. File PDF yang Anda ekspor bersih, profesional, dan langsung siap digunakan untuk keperluan kerja, kuliah, maupun administrasi resmi.',
  },
  {
    q: 'Apakah dokumen saya aman dan disimpan di server?',
    a: 'Secara bawaan semua diproses dan disimpan lokal di browser perangkat Anda, tanpa mengunggah dokumen ke server. Dokumen hanya dikirim ke cloud jika Anda masuk dengan Google dan mengaktifkan sinkronisasi, dan datanya terisolasi per workspace.',
  },
  {
    q: 'Apakah saya perlu login?',
    a: 'Tidak untuk scan dan ekspor PDF. Login Google bersifat opsional, dipakai untuk mencadangkan dokumen ke cloud dan membuat workspace tim.',
  },
  {
    q: 'Format file apa saja yang didukung?',
    a: 'Anda dapat memindai langsung menggunakan kamera perangkat atau mengunggah banyak file sekaligus dalam format JPG dan PNG, lalu mengekspornya menjadi satu dokumen PDF.',
  },
];

const TRUST_BADGES = [
  { label: 'No Watermark', Icon: ShieldIcon, tone: 'bg-blue-50 text-brand-600' },
  { label: '100% Gratis', Icon: BoltIcon, tone: 'bg-amber-50 text-amber-500' },
  { label: 'Export PDF Instan', Icon: FileIcon, tone: 'bg-emerald-50 text-emerald-600' },
  { label: 'Privasi Lokal', Icon: LockIcon, tone: 'bg-slate-100 text-slate-600' },
];

const NAV = [
  { href: '#fitur', label: 'Fitur' },
  { href: '#tools', label: 'Tools PDF' },
  { href: '#demo', label: 'Demo Interaktif' },
  { href: '#cara-kerja', label: 'Cara Kerja' },
  { href: '#faq', label: 'FAQ' },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] font-landing text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-700">
      {/* NAVBAR */}
      <header className="sticky top-0 z-50 w-full border-b border-slate-200/70 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="group flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-brand-600 to-blue-500 shadow-md shadow-blue-500/25 transition-transform group-hover:scale-105">
              <ViewfinderIcon className="h-6 w-6 text-white" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="font-display text-lg font-bold leading-none tracking-tight text-slate-900">ECamScanner</span>
                <span className="hidden items-center rounded-full border border-blue-100 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-brand-600 sm:inline-flex">v2.0 · Free</span>
              </div>
              <span className="mt-0.5 text-[11px] font-medium text-slate-500">No Watermark · Web App</span>
            </div>
          </Link>

          <nav className="hidden items-center gap-8 text-sm font-medium text-slate-600 md:flex" aria-label="Navigasi utama">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} className="transition-colors hover:text-brand-600">{n.label}</a>
            ))}
          </nav>

          <NavActions />
        </div>
      </header>

      <main>
        {/* HERO */}
        <section id="demo" className="bg-grid-pattern relative overflow-hidden pb-20 pt-12 lg:pb-28 lg:pt-20">
          <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[500px] w-[900px] -translate-x-1/2 rounded-full bg-linear-to-b from-blue-100/70 via-blue-50/40 to-transparent blur-3xl" />

          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-8">
              <Reveal immediate className="text-center lg:col-span-6 lg:text-left">
                <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-sm">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                  Berjalan langsung di browser — Tanpa instal aplikasi
                </div>

                <h1 className="mb-5 font-display text-3xl font-extrabold leading-[1.12] tracking-tight text-slate-900 sm:text-5xl lg:text-[3.35rem]">
                  Scan Dokumen Jadi <span className="bg-linear-to-r from-brand-600 to-blue-400 bg-clip-text text-transparent">PDF Tajam</span>, Tanpa Watermark &amp; 100% Gratis.
                </h1>

                <p className="mx-auto mb-8 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg lg:mx-0">
                  Ubah foto kamera atau upload multi-file JPG/PNG menjadi dokumen PDF siap cetak dalam hitungan detik. Privasi terjaga penuh karena proses dilakukan lokal di perangkat Anda.
                </p>

                <div className="mb-10 flex flex-col items-center justify-center gap-3.5 sm:flex-row lg:justify-start">
                  <SessionLink
                    href="/app"
                    className="btn-shimmer inline-flex w-full items-center justify-center gap-2.5 rounded-2xl bg-brand-600 px-7 py-3.5 font-semibold text-white shadow-glow transition-all hover:-translate-y-0.5 hover:bg-brand-700 sm:w-auto"
                    guest={<><CameraIcon className="h-5 w-5" />Mulai Scan Sekarang</>}
                    member={<><CameraIcon className="h-5 w-5" />Lanjut ke Dashboard</>}
                  />
                  <a href="#demo-interaktif" className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-6 py-3.5 font-semibold text-slate-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-slate-50 sm:w-auto">
                    <PlayIcon className="h-5 w-5 text-brand-600" />
                    Coba Demo Interaktif
                  </a>
                </div>

                <div className="grid grid-cols-2 items-center justify-center gap-3 text-xs font-medium text-slate-600 sm:flex sm:flex-wrap sm:gap-5 sm:text-sm lg:justify-start">
                  {TRUST_BADGES.map(({ label, Icon, tone }) => (
                    <div key={label} className="flex items-center justify-center gap-2 lg:justify-start">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="h-4 w-4" /></span>
                      {label}
                    </div>
                  ))}
                </div>
              </Reveal>

              <Reveal immediate delay={200} className="lg:col-span-6">
                <div id="demo-interaktif" className="relative mx-auto max-w-[440px] scroll-mt-28">
                  <div className="animate-float absolute -left-8 top-12 z-20 hidden items-center gap-2.5 rounded-2xl border border-slate-100 bg-white/95 px-3.5 py-2 shadow-soft backdrop-blur sm:flex">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><CheckIcon className="h-4 w-4" /></span>
                    <div>
                      <p className="text-[11px] font-bold leading-tight text-slate-800">PDF Siap Cetak</p>
                      <p className="text-[10px] text-slate-500">Tanpa Watermark</p>
                    </div>
                  </div>
                  <div className="animate-float-delayed absolute -right-6 bottom-20 z-20 hidden items-center gap-2 rounded-2xl border border-slate-100 bg-white/95 px-3.5 py-2 shadow-soft backdrop-blur sm:flex">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-500"><BoltIcon className="h-4 w-4" /></span>
                    <span className="text-xs font-bold text-slate-800">Auto Edge Detect</span>
                  </div>

                  <div className="relative z-10 rounded-[2rem] border border-slate-200/80 bg-white p-3 shadow-soft sm:p-4">
                    <div className="mb-2 flex items-center justify-between border-b border-slate-100 px-2 pb-3">
                      <div className="flex items-center gap-2">
                        <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-brand-600"><ViewfinderIcon className="h-3.5 w-3.5 text-white" /></div>
                        <span className="text-xs font-bold text-slate-800">ECamScanner Preview</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-slate-200" />
                        <span className="h-2 w-2 rounded-full bg-slate-200" />
                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      </div>
                    </div>
                    <HeroCompare />
                  </div>
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        {/* FITUR */}
        <section id="fitur" className="border-y border-slate-200/70 bg-white py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <Reveal className="mx-auto mb-14 max-w-2xl text-center">
              <span className="mb-3 inline-block rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-brand-600">Fitur Unggulan</span>
              <h2 className="mb-4 font-display text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Semua Kebutuhan Scan dalam Satu Aplikasi Web Ringan</h2>
              <p className="text-base text-slate-600 sm:text-lg">Dirancang agar cepat, bersih, dan langsung siap pakai tanpa perlu daftar akun atau khawatir kuota habis.</p>
            </Reveal>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              <TiltCard className="md:col-span-7" cardClassName="border border-slate-200/80 bg-[#F8FAFC] p-7 shadow-card">
                <div className="relative z-10 flex h-full flex-col justify-between">
                  <div>
                    <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-100 text-brand-600 shadow-sm"><CameraIcon className="h-6 w-6" /></div>
                    <h3 className="mb-2 font-display text-xl font-bold text-slate-900">Kamera Scan Langsung</h3>
                    <p className="max-w-md text-sm leading-relaxed text-slate-600 sm:text-base">Akses kamera langsung dari browser dengan deteksi tepi dokumen otomatis. Atur sudut potong dengan presisi agar hasil terlihat rata seperti menggunakan mesin scanner kantor.</p>
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-2 text-xs font-semibold text-brand-600">
                    {['Auto-Crop', 'Filter Tajam', 'HD Resolution'].map((t) => (
                      <span key={t} className="rounded-full border border-blue-100 bg-blue-50 px-2.5 py-1">{t}</span>
                    ))}
                  </div>
                </div>
              </TiltCard>

              <TiltCard className="md:col-span-5" delay={100} cardClassName="border border-slate-200/80 bg-[#F8FAFC] p-7 shadow-card">
                <div className="relative z-10">
                  <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 shadow-sm"><UploadIcon className="h-6 w-6" /></div>
                  <h3 className="mb-2 font-display text-xl font-bold text-slate-900">Upload Multi-file JPG/PNG</h3>
                  <p className="text-sm leading-relaxed text-slate-600 sm:text-base">Sudah punya foto di galeri? Pilih banyak file JPG atau PNG sekaligus untuk dirapikan secara batch dalam satu kali klik.</p>
                </div>
              </TiltCard>

              <TiltCard className="md:col-span-5" delay={200} cardClassName="border border-slate-200/80 bg-[#F8FAFC] p-7 shadow-card">
                <div className="relative z-10">
                  <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-600"><FileLinesIcon className="h-6 w-6" /></div>
                  <h3 className="mb-2 font-display text-xl font-bold text-slate-900">Export PDF Cepat</h3>
                  <p className="text-sm leading-relaxed text-slate-600 sm:text-base">Gabungkan banyak halaman dokumen ke satu file PDF siap cetak dengan ukuran file yang optimal dan teks tetap tajam.</p>
                </div>
              </TiltCard>

              <TiltCard className="md:col-span-7" delay={300} cardClassName="bg-linear-to-br from-blue-600 to-brand-700 p-7 text-white shadow-glow">
                <div className="relative z-10 flex h-full flex-col justify-between gap-6 sm:flex-row sm:items-center">
                  <div>
                    <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/20 bg-white/15 backdrop-blur"><ShieldCheckIcon className="h-6 w-6 text-amber-300" /></div>
                    <h3 className="mb-2 font-display text-xl font-bold">Tanpa Watermark &amp; Tanpa Login</h3>
                    <p className="max-w-md text-sm leading-relaxed text-blue-100 sm:text-base">Tidak ada logo mengganggu di hasil PDF Anda. Semua file diproses langsung di memori browser perangkat Anda sehingga privasi tetap terjaga.</p>
                  </div>
                  <div className="flex shrink-0 gap-2 sm:flex-col">
                    <span className="rounded-xl border border-white/20 bg-white/15 px-3.5 py-2 text-center text-xs font-semibold">100% Gratis</span>
                    <span className="rounded-xl border border-amber-300/30 bg-amber-400/20 px-3.5 py-2 text-center text-xs font-semibold text-amber-200">Privasi Lokal</span>
                  </div>
                </div>
              </TiltCard>

              <TiltCard className="md:col-span-12" delay={100} cardClassName="border border-slate-200/80 bg-[#F8FAFC] p-7 shadow-card">
                <div className="relative z-10 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-100 text-violet-600 shadow-sm"><UsersIcon className="h-6 w-6" /></div>
                    <div>
                      <h3 className="mb-2 font-display text-xl font-bold text-slate-900">Login Google &amp; Workspace Tim</h3>
                      <p className="max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">Opsional. Masuk dengan Google untuk mencadangkan dokumen ke cloud. Buat organisasi, undang rekan kerja, dan pisahkan dokumen per workspace dengan data yang terisolasi antar tim.</p>
                    </div>
                  </div>
                  <SessionLink
                    href="/login"
                    memberHref="/settings"
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-slate-50"
                    guest={<>Masuk dengan Google<ArrowRightIcon className="h-4 w-4" /></>}
                    member={<>Kelola Workspace<ArrowRightIcon className="h-4 w-4" /></>}
                  />
                </div>
              </TiltCard>
            </div>
          </div>
        </section>

        {/* TOOLS PDF */}
        <section id="tools" className="scroll-mt-16 bg-[#F8FAFC] py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <Reveal className="mx-auto mb-10 max-w-2xl text-center">
              <span className="mb-3 inline-block rounded-full bg-violet-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-violet-600">Tools PDF</span>
              <h2 className="mb-4 font-display text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Lebih dari Sekadar Scan: 15 Tools PDF Gratis</h2>
              <p className="text-base text-slate-600 sm:text-lg">Gabung, pisah, kompres, OCR, tanda tangan, sampai sensor data. Semua diproses di browser, file tidak dikirim ke server.</p>
            </Reveal>
            <Reveal><LandingTools /></Reveal>
          </div>
        </section>
        {/* CARA KERJA */}
        <section id="cara-kerja" className="bg-[#F8FAFC] py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <Reveal className="mx-auto mb-14 max-w-2xl text-center">
              <span className="mb-3 inline-block rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-emerald-700">Cara Kerja</span>
              <h2 className="mb-4 font-display text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Hanya 3 Langkah Mudah</h2>
              <p className="text-base text-slate-600">Klik setiap langkah di bawah untuk melihat simulasi proses scan di ECamScanner.</p>
            </Reveal>
            <Reveal><StepsDemo /></Reveal>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-slate-200/70 bg-white py-20">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <Reveal className="mb-12 text-center">
              <span className="mb-3 inline-block rounded-full bg-amber-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-amber-600">FAQ</span>
              <h2 className="font-display text-3xl font-extrabold tracking-tight text-slate-900">Pertanyaan yang Sering Diajukan</h2>
            </Reveal>
            <Reveal><Faq items={FAQ_ITEMS} /></Reveal>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-[#F8FAFC] px-4 py-16 sm:px-6">
          <Reveal className="mx-auto max-w-5xl">
            <div className="relative overflow-hidden rounded-[2rem] bg-linear-to-r from-brand-600 via-blue-600 to-blue-500 px-6 py-12 text-center shadow-glow sm:px-14 sm:py-16">
              <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'radial-gradient(white 1.5px, transparent 1.5px)', backgroundSize: '24px 24px' }} />
              <div className="relative z-10 mx-auto max-w-2xl">
                <h2 className="mb-4 font-display text-2xl font-extrabold tracking-tight text-white sm:text-4xl">Siap Merapikan Dokumen Pertama Anda?</h2>
                <p className="mb-8 text-sm text-blue-100 sm:text-base">Buka ECamScanner sekarang langsung dari browser ponsel atau laptop Anda. Cepat, ringan, dan bebas watermark.</p>
                <SessionLink
                  href="/app"
                  className="btn-shimmer inline-flex items-center gap-2.5 rounded-2xl bg-white px-8 py-4 font-bold text-brand-600 shadow-lg transition-all hover:-translate-y-0.5 hover:bg-blue-50"
                  guest={<><CameraIcon className="h-5 w-5" />Mulai Scan Sekarang</>}
                  member={<><CameraIcon className="h-5 w-5" />Buka Dashboard</>}
                />
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 bg-white py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 sm:flex-row sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600"><ViewfinderIcon className="h-4 w-4 text-white" /></div>
            <div className="text-sm">
              <span className="font-display font-bold text-slate-900">ECamScanner</span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span className="text-xs text-slate-500">Free · No Watermark · v2.0</span>
            </div>
          </div>
          <div className="flex items-center gap-6 text-xs font-medium text-slate-500">
            <a href="#fitur" className="transition-colors hover:text-brand-600">Fitur</a>
            <a href="#tools" className="transition-colors hover:text-brand-600">Tools</a>
            <a href="#cara-kerja" className="transition-colors hover:text-brand-600">Cara Kerja</a>
            <a href="#faq" className="transition-colors hover:text-brand-600">FAQ</a>
            <SessionLink href="/login" memberHref="/settings" className="transition-colors hover:text-brand-600" guest="Masuk" member="Akun Saya" />
            <Link href="/app" className="transition-colors hover:text-brand-600">Buka Aplikasi</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
