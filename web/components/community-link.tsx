import { ArrowUpRight } from 'lucide-react'
import data from '@/generated/community.json'
import { participation, formatNumber } from '@/lib/community'
import styles from '@/app/community/community.module.css'

export function CommunityLink(){
  const {total,issues}=participation(data)
  return <a className={styles.homeLink} href="/community/">
    <span>OpenPool community</span>
    {total!==null&&<span>{formatNumber(total)} verified {total===1?'project':'projects'}</span>}
    {issues!==null&&<span>{formatNumber(issues)} eligible {issues===1?'issue':'issues'}</span>}
    <ArrowUpRight size={16} aria-hidden/>
  </a>
}
