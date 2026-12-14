import * as React from 'react'; import {cn} from '../../lib'; export function Input(p:React.InputHTMLAttributes<HTMLInputElement>){return <input {...p} className={cn('input',p.className)}/>}
