'use client';

import { useRef, type ReactNode } from 'react';
import Reveal from './Reveal';

interface TiltCardProps {
  children: ReactNode;
  /** Kelas untuk pembungkus (penempatan grid). */
  className?: string;
  /** Kelas untuk kartu (latar, border, padding). */
  cardClassName?: string;
  delay?: number;
}

/** Kartu dengan efek miring 3D halus dan cahaya yang mengikuti kursor. */
export default function TiltCard({ children, className = '', cardClassName = '', delay = 0 }: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const card = ref.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    card.style.setProperty('--mouse-x', `${x}px`);
    card.style.setProperty('--mouse-y', `${y}px`);
    const rotateX = ((y - rect.height / 2) / (rect.height / 2)) * -2.5;
    const rotateY = ((x - rect.width / 2) / (rect.width / 2)) * 2.5;
    card.style.transform = `perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-2px)`;
  };

  const onLeave = () => {
    if (ref.current) ref.current.style.transform = 'perspective(900px) rotateX(0) rotateY(0) translateY(0)';
  };

  return (
    <Reveal className={className} delay={delay}>
      <div ref={ref} onMouseMove={onMove} onMouseLeave={onLeave} className={`tilt-card h-full rounded-2xl ${cardClassName}`}>
        {children}
      </div>
    </Reveal>
  );
}
