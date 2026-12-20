import "./config.js";               // must stay first: sets live mode before the app loads
import { createRoot } from "react-dom/client";
import App from "./dagdagpuhunan-system.jsx";

createRoot(document.getElementById("root")).render(<App />);
