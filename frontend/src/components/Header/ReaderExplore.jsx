import ExploreDropdown from "../ExploreDropdown";
import "./ReaderExplore.css";

// The shared Explore disclosure (same links, keyboard and focus behavior as
// the landing header), dressed for the Bible reader's top header. Only the
// wrapper class and its stylesheet are reader-specific.
export default function ReaderExplore({ mobile = false, onNavigate }) {
    return (
        <div className={`reader-explore${mobile ? " reader-explore--mobile" : ""}`}>
            <ExploreDropdown onNavigate={onNavigate} />
        </div>
    );
}
