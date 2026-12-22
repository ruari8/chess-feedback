import type { ComponentProps, MouseEvent } from 'react';
import { navigate } from './router';

export function Link({ to, onClick, ...props }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) {
  return (
    <a
      {...props}
      href={to}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(to);
      }}
    />
  );
}
