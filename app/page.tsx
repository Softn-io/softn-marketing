import type { Metadata } from 'next'
import { Footer } from '@components/layout/Footer'
import { Header } from '@components/layout/Header'
import { Agent } from '@components/sections/Agent'
import { FAQ } from '@components/sections/FAQ'
import { FinalCta } from '@components/sections/FinalCta'
import { Hero } from '@components/sections/Hero'
import { Method } from '@components/sections/Method'
import { Offers } from '@components/sections/Offers'
import { ThisSite } from '@components/sections/ThisSite'
import { SECTION_IDS } from '@/lib/navigation/anchors'
import { metadataContent } from '@/locales/fr/metadata'

const { home } = metadataContent

/** Home metadata: the one-page site is the production home page, indexed and canonical on `/`. */
export const metadata: Metadata = {
  title: home.title,
  description: home.description,
  alternates: { canonical: '/' },
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    url: '/',
    title: home.openGraph.title,
    description: home.openGraph.description,
    locale: home.openGraph.locale,
  },
}

/** Home page: the full one-page site — header, every section, footer. */
const Home = () => {
  return (
    <>
      <Header />
      <main id={SECTION_IDS.main} className="flex flex-1 flex-col bg-base text-foreground">
        <Hero />
        <Offers />
        <Method />
        <Agent />
        <ThisSite />
        <FAQ />
        <FinalCta />
      </main>
      <Footer />
    </>
  )
}

export default Home
