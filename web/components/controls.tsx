'use client'

import * as Dialog from '@radix-ui/react-dialog'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Button as RadixButton } from '@radix-ui/themes/components/button'
import { Theme } from '@radix-ui/themes/components/theme'
import { X, ChevronDown, Check, LoaderCircle } from 'lucide-react'
import { MotionConfig, motion } from 'motion/react'
import { useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { Toaster, toast } from 'sonner'
import { clsx } from 'clsx'
import { Github } from './brand'

export function Surface({children}:{children:ReactNode}) {
  return <MotionConfig reducedMotion="user">
    <Tooltip.Provider delayDuration={250}>
      <Theme appearance="dark" accentColor="mint" grayColor="slate" radius="large" hasBackground={false}>
        {children}
      </Theme>
      <Toaster theme="dark" position="bottom-center" richColors closeButton/>
    </Tooltip.Provider>
  </MotionConfig>
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> & {
  href?:string; look?:'bright'|'muted'|'plain'|'white'; compact?:boolean; external?:boolean
}
export function Button({href,look='bright',compact=false,external,children,className,...props}:ButtonProps){
  const styles=clsx('op-btn',look,compact && 'compact',className)
  if(href) return <RadixButton asChild className={styles} size="3" variant="ghost">
    <a href={href} aria-label={props['aria-label']} {...(external?{rel:'noreferrer',target:'_blank'}:{})}>{children}</a>
  </RadixButton>
  return <RadixButton type="button" className={styles} size="3" variant="ghost" {...props}>{children}</RadixButton>
}

export function Tip({label, children}:{label:string;children:ReactNode}){
  return <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="op-tip" sideOffset={8}>{label}<Tooltip.Arrow/></Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>
}

export function Modal({open,close,title,description,className,children}:{open:boolean;close:()=>void;title:string;description:string;className?:string;children:ReactNode}){
  return <Dialog.Root open={open} onOpenChange={v=>{if(!v)close()}}><Dialog.Portal>
    <Dialog.Overlay className="op-shade"/>
    <Dialog.Content className={clsx('op-modal',className)} onOpenAutoFocus={e=>{if(!className?.includes('palette'))e.preventDefault()}}>
      <Dialog.Title className="op-modal-title">{title}</Dialog.Title>
      <Dialog.Description className="op-modal-desc">{description}</Dialog.Description>
      <Dialog.Close className="op-icon op-close" aria-label="Close"><X size={18}/></Dialog.Close>
      <motion.div initial={{opacity:.5,y:5}} animate={{opacity:1,y:0}} transition={{duration:.18}}>{children}</motion.div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
}

export function Options<T extends string>({options,value,onChange,label,icon}:{options:Record<T,string>;value:T;onChange:(value:T)=>void;label:string;icon?:ReactNode}){
  return <Menu.Root><Menu.Trigger className="op-option" aria-label={label+', '+options[value]}>
    {icon}{options[value]} <ChevronDown size={14}/></Menu.Trigger>
    <Menu.Portal><Menu.Content className="op-menu" align="end" sideOffset={7} collisionPadding={14}>
    <Menu.RadioGroup value={value} onValueChange={v=>onChange(v as T)}>
    {(Object.keys(options) as T[]).map(key=><Menu.RadioItem key={key} className="op-menu-item" value={key}>
      {options[key]}<Menu.ItemIndicator><Check size={15}/></Menu.ItemIndicator></Menu.RadioItem>)}
    </Menu.RadioGroup></Menu.Content></Menu.Portal></Menu.Root>
}

export function SignInAction({available,small=false}:{available:boolean;small?:boolean}){
  const [busy,setBusy]=useState(false)
  async function start(){
    setBusy(true)
    try{
      const {signIn}=await import('next-auth/react')
      await signIn('github',{redirectTo:'/account'})
    }catch{toast.error('Could not reach GitHub. Please try again.');setBusy(false)}
  }
  return available?<Button look="white" compact={small} onClick={start} disabled={busy}>
    {busy?<LoaderCircle className="spin" size={18}/>:<Github size={20}/>}
    {busy?'Opening GitHub…':'Continue with GitHub'}</Button>
    :<p className="op-muted">GitHub sign-in is unavailable on this host. All project tools work as a guest.</p>
}
