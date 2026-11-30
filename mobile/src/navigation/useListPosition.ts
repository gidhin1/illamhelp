import { useCallback, useEffect, useRef } from "react";
import { ScrollView, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

export function useListPosition(active: boolean) {
  const ref = useRef<ScrollView>(null);
  const offset = useRef(0);
  const target = useRef<number | null>(null);
  const content = useRef(0);
  const viewport = useRef(0);
  const frame = useRef(0);

  const afterLayout = useCallback(() => {
    if (!active || target.current === null) return;
    cancelAnimationFrame(frame.current);
    // Android applies its own clamp as each layout commits. Restore after the
    // commit, including later commits as freshly authorized cards fill the view.
    frame.current = requestAnimationFrame(() => {
      if (target.current !== null && viewport.current > 0) {
        ref.current?.scrollTo({ y: Math.min(target.current, Math.max(0, content.current - viewport.current)), animated: false });
      }
    });
  }, [active]);

  useEffect(() => {
    afterLayout();
    return () => cancelAnimationFrame(frame.current);
  }, [afterLayout]);

  return {
    remember: () => { target.current = offset.current; },
    props: {
      ref,
      scrollEventThrottle: 16,
      onLayout: (event: LayoutChangeEvent) => {
        viewport.current = event.nativeEvent.layout.height;
        afterLayout();
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (active) offset.current = event.nativeEvent.contentOffset.y;
      },
      onTouchStart: () => { target.current = null; },
      onScrollBeginDrag: () => { target.current = null; },
      onContentSizeChange: (_width: number, height: number) => { content.current = height; afterLayout(); }
    }
  };
}
