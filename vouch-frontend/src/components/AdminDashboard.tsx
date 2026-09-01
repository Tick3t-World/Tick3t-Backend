import { StaffManagement } from "./StaffManagement";

/**
 * The organizer management area intentionally exposes only endpoint-backed
 * functionality. Flag review and report export will be added when their live
 * workflows are ready rather than showing fabricated records.
 */
export const AdminDashboard = () => <StaffManagement />;