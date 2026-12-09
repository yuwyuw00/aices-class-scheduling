import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Instructor,
  UserCreatePayload,
  UserRole,
  UserUpdatePayload,
} from '../types/aices';

interface UserManagementViewProps {
  currentUser: AuthUser;
  users: AuthUser[];
  instructors: Instructor[];
  isLoading: boolean;
  onCreateUser: (payload: UserCreatePayload) => Promise<void>;
  onUpdateUser: (userId: string, payload: UserUpdatePayload) => Promise<void>;
  onDeleteUser: (userId: string) => Promise<void>;
}

interface UserFormState {
  mode: 'create' | 'edit';
  userId?: string;
  username: string;
  full_name: string;
  email: string;
  password: string;
  role: UserRole;
  linked_instructor_id: string;
  is_active: boolean;
}

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Admin',
  MAIN_SCHEDULER: 'Main Scheduler',
  INSTRUCTOR: 'Instructor',
};

const ROLE_STYLES: Record<UserRole, string> = {
  ADMIN: 'bg-teal-50 text-teal-800 border-teal-200',
  MAIN_SCHEDULER: 'bg-sky-50 text-sky-800 border-sky-200',
  INSTRUCTOR: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const UserManagementView: React.FC<UserManagementViewProps> = ({
  currentUser,
  users,
  instructors,
  isLoading,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
}) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'ALL'>('ALL');
  const [modalState, setModalState] = useState<UserFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AuthUser | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const instructorMap = useMemo(() => {
    const map = new Map<string, Instructor>();
    instructors.forEach((ins) => map.set(ins.instructor_id, ins));
    return map;
  }, [instructors]);

  const activeAdminCount = useMemo(
    () => users.filter((u) => u.role === 'ADMIN' && u.is_active).length,
    [users]
  );

  const stats = useMemo(() => {
    return {
      total: users.length,
      admins: users.filter((u) => u.role === 'ADMIN').length,
      schedulers: users.filter((u) => u.role === 'MAIN_SCHEDULER').length,
      instructors: users.filter((u) => u.role === 'INSTRUCTOR').length,
      active: users.filter((u) => u.is_active).length,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      const insName = u.linked_instructor_id
        ? instructorMap.get(u.linked_instructor_id)?.name ?? ''
        : '';
      return (
        u.username.toLowerCase().includes(q) ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.linked_instructor_id ?? '').toLowerCase().includes(q) ||
        insName.toLowerCase().includes(q)
      );
    });
  }, [instructorMap, roleFilter, search, users]);

  const openCreateModal = () => {
    setFormError(null);
    setModalState({
      mode: 'create',
      username: '',
      full_name: '',
      email: '',
      password: '',
      role: 'INSTRUCTOR',
      linked_instructor_id: '',
      is_active: true,
    });
  };

  const openEditModal = (user: AuthUser) => {
    setFormError(null);
    setModalState({
      mode: 'edit',
      userId: user.user_id,
      username: user.username,
      full_name: user.full_name,
      email: user.email,
      password: '',
      role: user.role,
      linked_instructor_id: user.linked_instructor_id ?? '',
      is_active: user.is_active,
    });
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalState) return;
    setFormError(null);

    const fullName = modalState.full_name.trim();
    const email = modalState.email.trim().toLowerCase();

    if (fullName.length < 2) {
      setFormError('Full name must be at least 2 characters.');
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setFormError('Please provide a valid email address.');
      return;
    }

    if (modalState.mode === 'create') {
      const username = modalState.username.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(username)) {
        setFormError(
          "Username must be 3-48 characters using lowercase letters, numbers, '.', '_', or '-'."
        );
        return;
      }
      if (modalState.password.length < 6) {
        setFormError('Password must be at least 6 characters.');
        return;
      }
    } else if (modalState.password && modalState.password.length < 6) {
      setFormError('New password must be at least 6 characters.');
      return;
    }

    setIsSaving(true);
    try {
      if (modalState.mode === 'create') {
        await onCreateUser({
          username: modalState.username.trim().toLowerCase(),
          full_name: fullName,
          email,
          password: modalState.password,
          role: modalState.role,
          linked_instructor_id:
            modalState.role === 'INSTRUCTOR' && modalState.linked_instructor_id
              ? modalState.linked_instructor_id
              : null,
          is_active: modalState.is_active,
        });
      } else if (modalState.userId) {
        const patch: UserUpdatePayload = {
          full_name: fullName,
          email,
          role: modalState.role,
          linked_instructor_id:
            modalState.role === 'INSTRUCTOR'
              ? modalState.linked_instructor_id || null
              : null,
          is_active: modalState.is_active,
        };
        if (modalState.password.trim()) {
          patch.password = modalState.password;
        }
        await onUpdateUser(modalState.userId, patch);
      }
      setModalState(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save user account.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (user: AuthUser) => {
    const isLastActiveAdmin =
      user.role === 'ADMIN' && user.is_active && activeAdminCount <= 1;
    if (isLastActiveAdmin) return;
    await onUpdateUser(user.user_id, { is_active: !user.is_active });
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDeleteUser(pendingDelete.user_id);
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            User Management
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Create and manage system accounts, assign RBAC roles, and link faculty logins to
            Master Data instructors.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span>Add User</span>
        </button>
      </div>

      {/* Role Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500">Total Users</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {stats.total}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500">Admins</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-teal-800">
            {stats.admins}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500">Main Schedulers</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-sky-800">
            {stats.schedulers}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500">Instructors</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-800">
            {stats.instructors}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-medium text-slate-500">Active Accounts</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.active}
          </div>
        </div>
      </div>

      {/* Filter Toolbar & Users Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, full name, email, or instructor..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as UserRole | 'ALL')}
              className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            >
              <option value="ALL">All Roles</option>
              <option value="ADMIN">Admin</option>
              <option value="MAIN_SCHEDULER">Main Scheduler</option>
              <option value="INSTRUCTOR">Instructor</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Username</th>
                <th className="py-2.5 px-4">Full Name</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Linked Instructor</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {isLoading ? (
                [0, 1, 2].map((i) => (
                  <tr key={i}>
                    <td colSpan={6} className="py-3.5 px-4">
                      <div className="h-5 bg-slate-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                    <Users className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                    No user accounts match your current filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const linkedIns = user.linked_instructor_id
                    ? instructorMap.get(user.linked_instructor_id)
                    : undefined;
                  const isSelf = user.user_id === currentUser.user_id;
                  const isLastActiveAdmin =
                    user.role === 'ADMIN' && user.is_active && activeAdminCount <= 1;

                  return (
                    <tr
                      key={user.user_id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{user.username}</span>
                          {isSelf && (
                            <span className="text-[10px] font-sans font-medium text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{user.email}</div>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">
                        {user.full_name}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${ROLE_STYLES[user.role]}`}
                        >
                          {user.role === 'ADMIN' && <Shield className="w-3 h-3 shrink-0" />}
                          {ROLE_LABELS[user.role]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {user.role === 'INSTRUCTOR' ? (
                          user.linked_instructor_id ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-800">
                                {user.linked_instructor_id}
                              </span>
                              {linkedIns && (
                                <span className="text-slate-500">· {linkedIns.name}</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-amber-700">Unlinked</span>
                          )
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {user.is_active ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 font-medium">
                            <UserX className="w-3.5 h-3.5 shrink-0" />
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            title="Edit user or reset password"
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                            aria-label={`Edit ${user.username}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isLastActiveAdmin}
                            onClick={() => void handleToggleActive(user)}
                            title={
                              isLastActiveAdmin
                                ? 'Cannot deactivate the last active Admin'
                                : user.is_active
                                ? 'Deactivate user'
                                : 'Activate user'
                            }
                            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 disabled:opacity-35 disabled:cursor-not-allowed rounded cursor-pointer"
                            aria-label={
                              user.is_active
                                ? `Deactivate ${user.username}`
                                : `Activate ${user.username}`
                            }
                          >
                            {user.is_active ? (
                              <UserX className="w-3.5 h-3.5" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isSelf || isLastActiveAdmin}
                            onClick={() => setPendingDelete(user)}
                            title={
                              isSelf
                                ? 'Cannot delete your own active account'
                                : isLastActiveAdmin
                                ? 'Cannot delete the last active Admin'
                                : 'Delete user'
                            }
                            className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-35 disabled:cursor-not-allowed rounded cursor-pointer"
                            aria-label={`Delete ${user.username}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit User Modal */}
      {modalState && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-modal-title"
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 id="user-modal-title" className="text-sm font-bold text-slate-900">
                  {modalState.mode === 'create'
                    ? 'Create User Account'
                    : `Edit User — ${modalState.username}`}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {modalState.mode === 'create'
                    ? 'Assign credentials, RBAC role, and optional instructor mapping.'
                    : 'Update profile, role assignment, active status, or reset password.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="px-3 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={modalState.username}
                    disabled={modalState.mode === 'edit' || isSaving}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, username: e.target.value } : prev
                      )
                    }
                    placeholder="e.g. prof.santos"
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Role
                  </label>
                  <select
                    value={modalState.role}
                    disabled={isSaving}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setModalState((prev) =>
                        prev
                          ? {
                              ...prev,
                              role: nextRole,
                              linked_instructor_id:
                                nextRole === 'INSTRUCTOR' ? prev.linked_instructor_id : '',
                            }
                          : prev
                      );
                    }}
                    className="w-full h-9 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="ADMIN">Admin</option>
                    <option value="MAIN_SCHEDULER">Main Scheduler</option>
                    <option value="INSTRUCTOR">Instructor</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={modalState.full_name}
                  disabled={isSaving}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, full_name: e.target.value } : prev
                    )
                  }
                  placeholder="e.g. Prof. Maria Clara Santos"
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={modalState.email}
                  disabled={isSaving}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, email: e.target.value } : prev
                    )
                  }
                  placeholder="name@columban.edu.ph"
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {modalState.mode === 'create'
                    ? 'Password'
                    : 'Reset Password (optional)'}
                </label>
                <input
                  type="password"
                  value={modalState.password}
                  disabled={isSaving}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, password: e.target.value } : prev
                    )
                  }
                  placeholder={
                    modalState.mode === 'create'
                      ? 'Minimum 6 characters'
                      : 'Leave blank to keep existing password'
                  }
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              {modalState.role === 'INSTRUCTOR' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Linked Master Data Instructor
                  </label>
                  <select
                    value={modalState.linked_instructor_id}
                    disabled={isSaving}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, linked_instructor_id: e.target.value } : prev
                      )
                    }
                    className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  >
                    <option value="">Not linked yet</option>
                    {instructors.map((ins) => (
                      <option key={ins.instructor_id} value={ins.instructor_id}>
                        {ins.instructor_id} — {ins.name} ({ins.employment_type})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Automatically filters the Instructor portal to this faculty member&apos;s
                    teaching schedule.
                  </p>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={modalState.is_active}
                  disabled={isSaving}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, is_active: e.target.checked } : prev
                    )
                  }
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Account is active (allowed to sign in)</span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setModalState(null)}
                  className="h-9 px-3.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-9 px-4 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {isSaving
                    ? 'Saving...'
                    : modalState.mode === 'create'
                    ? 'Create Account'
                    : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">Delete User Account</h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Are you sure you want to permanently delete{' '}
                <span className="font-semibold text-slate-900">
                  {pendingDelete.full_name}
                </span>{' '}
                (<code className="font-mono text-slate-800">{pendingDelete.username}</code>)?
                This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setPendingDelete(null)}
                className="h-9 px-3.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="h-9 px-4 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-md cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Delete User'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
