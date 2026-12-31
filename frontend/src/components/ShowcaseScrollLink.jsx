import { Link, useLocation } from "react-router-dom";

const destination = "/#how-it-works";

export default function ShowcaseScrollLink({ children, onNavigate, ...props }) {
    const location = useLocation();

    const handleClick = event => {
        onNavigate?.();
        if (location.pathname !== "/" || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const target = document.getElementById("how-it-works");
        if (!target?.scrollIntoView) return;
        event.preventDefault();
        if (window.location.hash !== "#how-it-works") window.history.pushState(null, "", destination);
        target.scrollIntoView({
            behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
            block: "start",
        });
    };

    return <Link {...props} to={destination} state={{ smoothHash: true }} onClick={handleClick}>{children}</Link>;
}
