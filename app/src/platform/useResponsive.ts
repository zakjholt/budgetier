// Replaces Actual's useResponsive (see config/shared.mts): Signal always uses
// the phone layout of Actual's components, whatever the window width.
import { useEffect, useState } from 'react';

function size() {
  return typeof window === 'undefined'
    ? { width: 390, height: 844 }
    : { width: window.innerWidth, height: window.innerHeight };
}

export function useResponsive() {
  const [{ width, height }, setSize] = useState(size);
  useEffect(() => {
    const onResize = () => setSize(size());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return {
    atLeastMediumWidth: false,
    isNarrowWidth: true,
    isSmallWidth: false,
    isMediumWidth: false,
    isWideWidth: false,
    height,
    width,
  };
}
