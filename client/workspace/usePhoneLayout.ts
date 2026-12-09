import { useEffect, useState } from "react";

// Match the phone composition in style.css, including short landscape phones.
const phoneQuery = "(max-width: 620px), (max-width: 900px) and (max-height: 500px) and (pointer: coarse)";
function useMediaQuery(condition: string) {
  const [matches, setMatches] = useState(() => matchMedia(condition).matches);
  useEffect(() => {
    const query = matchMedia(condition);
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [condition]);
  return matches;
}

export function usePhoneLayout() {
  return useMediaQuery(phoneQuery);
}

export function useInlineHelp() {
  return useMediaQuery(phoneQuery + ", (hover: none)");
}
