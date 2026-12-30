import { Demo } from '@/components/demo'
import { ArrowLeft } from 'lucide-react'
export const metadata={title:'Try a contribution'}
export default function Example(){
  return <main className="frame hero-example">
    <a href="/#projects"><ArrowLeft size={16}/>Project directory</a>
    <h1>Try a sample fix</h1>
    <p>Use a fictional repository to review a diff and download a patch. Nothing is posted to GitHub.</p>
    <Demo/>
  </main>
}
