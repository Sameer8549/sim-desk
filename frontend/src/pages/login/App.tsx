import { useEffect } from "react";
import { OperatorLoginCard } from "../../components/OperatorAuthGate";
import { getMe } from "../../lib/api";

export default function App() {
  function redirectNext() {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/home/index.html";
    window.location.href = safeNext;
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reset")) return;
    getMe()
      .then(() => {
        redirectNext();
      })
      .catch(() => {
        // Stay on login page
      });
  }, []);

  return <OperatorLoginCard onAuthenticated={() => redirectNext()} />;
}
