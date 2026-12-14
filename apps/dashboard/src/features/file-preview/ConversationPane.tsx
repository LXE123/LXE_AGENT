import { Component, createRef, type ReactNode } from "react";
import { animateTransition, motionEnabled } from "../../shared/motion";

type Props = { session: string; left: boolean; right: boolean; full: boolean; children: ReactNode };

// Measure only on a dock toggle. Keep the chat at its final width throughout
// the animation so wrapping, the virtual list and the code viewer settle once.
export class ConversationPane extends Component<Props, object, number | null> {
  private pane = createRef<HTMLDivElement>();
  private slide?: Animation;

  getSnapshotBeforeUpdate(previous: Props) {
    const { session, left, right, full } = this.props;
    if (session !== previous.session || full || previous.full ||
      (left === previous.left && right === previous.right) ||
      !motionEnabled()) return null;
    const rect = this.pane.current!.getBoundingClientRect();
    return rect.left + rect.width / 2;
  }

  componentDidUpdate(previous: Props, _state: object, center: number | null) {
    if (previous.session !== this.props.session || this.props.full) this.slide?.cancel();
    if (center == null) return;
    const pane = this.pane.current!;
    // A second toggle starts at the current visual position, even mid-slide.
    this.slide?.cancel();
    const rect = pane.getBoundingClientRect();
    const delta = center - (rect.left + rect.width / 2);
    if (Math.abs(delta) < 1) return;
    const style = getComputedStyle(pane);
    this.slide = animateTransition(pane, [{ transform: `translateX(${delta}px)` }, { transform: "none" }], {
      duration: parseFloat(style.getPropertyValue("--duration-base")),
      easing: style.getPropertyValue("--ease-out").trim(),
    });
  }

  render() {
    return <div ref={this.pane} className="file-layout-main">{this.props.children}</div>;
  }
}
