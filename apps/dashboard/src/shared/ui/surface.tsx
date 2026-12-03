import { useId, type ComponentPropsWithRef, type ReactNode, type Ref } from "react";
import "./surface.css";

type Padding = "none" | "sm" | "md" | "lg";

interface PanelProps extends Omit<ComponentPropsWithRef<"section">, "title"> {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  padding?: Padding;
}

export function Panel({ title, description, actions, headingLevel = 2, padding = "md", className, children, ref, ...props }: PanelProps) {
  const headingId = useId();
  const classes = className ? `ui-panel ${className}` : "ui-panel";
  if (title == null || title === false || title === "") {
    return <div {...props} ref={ref as Ref<HTMLDivElement>} className={classes} data-padding={padding}>{children}</div>;
  }
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return <section {...props} ref={ref} className={classes} data-padding={padding} aria-labelledby={headingId}>
    <header className="ui-panel-header">
      <div className="ui-panel-heading">
        <Heading id={headingId}>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="ui-panel-actions">{actions}</div>}
    </header>
    {children}
  </section>;
}

interface CardProps extends Omit<ComponentPropsWithRef<"div">, "onClick"> {
  padding?: Padding;
  interactive?: boolean;
  /** "quiet" sits one step below the panel it is in; "raised" is for cards placed straight on a white page with no panel around them. */
  variant?: "quiet" | "raised";
  onClick?: never;
}

export function Card({ padding = "md", interactive, variant = "quiet", className, onClick: _onClick, ...props }: CardProps) {
  return <div {...props} className={className ? `ui-card ${className}` : "ui-card"} data-padding={padding}
    data-interactive={interactive || undefined} data-variant={variant === "raised" ? "raised" : undefined} />;
}

type CardLinkProps = (ComponentPropsWithRef<"a"> & { href: string }) | (ComponentPropsWithRef<"button"> & { href?: never });

export function CardLink(props: CardLinkProps) {
  const className = props.className ? `ui-card-link ${props.className}` : "ui-card-link";
  if (props.href !== undefined) return <a {...props} className={className} />;
  const { type = "button", ...rest } = props;
  return <button {...rest} className={className} type={type} />;
}
