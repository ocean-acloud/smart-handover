import * as React from 'react'; import {cn} from '../../lib';
export function Card(p:React.HTMLAttributes<HTMLDivElement>){return <div {...p} className={cn('card',p.className)}/>}
export function CardHeader(p:React.HTMLAttributes<HTMLDivElement>){return <div {...p} className={cn('card-header',p.className)}/>}
export function CardTitle(p:React.HTMLAttributes<HTMLHeadingElement>){return <h2 {...p} className={cn('card-title',p.className)}/>}
export function CardContent(p:React.HTMLAttributes<HTMLDivElement>){return <div {...p} className={cn('card-content',p.className)}/>}
