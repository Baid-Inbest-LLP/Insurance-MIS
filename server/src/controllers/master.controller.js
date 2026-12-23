import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Branch, LocationCity, User } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";
import { ROLES, isHod, isStaffRole, isSuperAdmin } from "../constants/roles.js";
import { resetUserPassword } from "../services/auth.service.js";
import {
  assertActiveDepartments,
  assertNoOtherHod,
} from "../services/department.service.js";

const crud = (Model, name) => ({
  list: asyncHandler(async (req, res) => {
    const filter = req.query.activeOnly === "false" ? {} : { isActive: true };
    const items = await Model.find(filter).sort({ name: 1 }).lean();
    ApiResponse.success(res, items);
  }),
  create: asyncHandler(async (req, res) => {
    const item = await Model.create(req.body);
    ApiResponse.created(res, item, `${name} created`);
  }),
  update: asyncHandler(async (req, res) => {
    const item = await Model.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });
    if (!item) throw ApiError.notFound(`${name} not found`);
    ApiResponse.success(res, item, `${name} updated`);
  }),
  remove: asyncHandler(async (req, res) => {
    const item = await Model.findByIdAndDelete(req.params.id);
    if (!item) throw ApiError.notFound(`${name} not found`);
    ApiResponse.success(res, null, `${name} deleted`);
  }),
});

const branchCrud = crud(Branch, "Branch");

// Branches are referenced by historical policies. Archive them instead of
// deleting the document so policy lists/details can always resolve the office.
export const branchController = {
  ...branchCrud,
  remove: asyncHandler(async (req, res) => {
    const branch = await Branch.findByIdAndUpdate(
      req.params.id,
      { isActive: false, isDefault: false },
      { new: true, runValidators: true },
    );
    if (!branch) throw ApiError.notFound("Branch not found");
    ApiResponse.success(res, null, "Branch archived");
  }),
};

// Every active city, used by the branch form.
export const getLocationCities = asyncHandler(async (_req, res) => {
  const cities = await LocationCity.find({ isActive: true })
    .select("name")
    .sort({ createdAt: 1 })
    .lean();
  ApiResponse.success(res, cities);
});

const canManageUser = (actorRole, targetRole) =>
  (isSuperAdmin(actorRole) && targetRole !== ROLES.SUPERADMIN) ||
  (actorRole === ROLES.ADMIN && targetRole === ROLES.HOD);

export const listUsers = asyncHandler(async (req, res) => {
  const users = await User.find()
    .select("name userName role isActive departments commissionAccess")
    .populate("departments", "name")
    .sort({ createdAt: 1 })
    .lean();
  ApiResponse.success(res, users);
});

export const updateUser = asyncHandler(async (req, res) => {
  const actor = req.user;
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound("User not found");

  const isSelf = user._id.equals(actor._id);
  if (!isSelf && !canManageUser(actor.role, user.role)) {
    throw ApiError.forbidden("You do not have permission to manage this user");
  }

  const { name, userName, role, isActive, departments, commissionAccess } = req.body;
  const wasActive = user.isActive;
  const wasHod = isHod(user.role);
  if (name !== undefined) user.name = name;
  if (role !== undefined && role !== user.role) {
    if (actor.role === ROLES.ADMIN) {
      throw ApiError.forbidden("Admins cannot change an HOD's role");
    }
    if (isSuperAdmin(user.role))
      throw ApiError.forbidden("Superadmin role cannot be changed");
    user.role = role;
    if (!isStaffRole(role)) user.departments = [];
    if (!isHod(role)) user.commissionAccess = false;
  }
  if (departments !== undefined && isStaffRole(user.role)) {
    const addedDepartments = departments.filter(
      (id) => !user.departments.some((current) => current.equals(id)),
    );
    if (addedDepartments.length)
      await assertActiveDepartments(addedDepartments);
    user.departments = departments;
  }
  if (userName !== undefined) {
    const existing = await User.findOne({
      userName,
      _id: { $ne: user._id },
    });
    if (existing) throw ApiError.conflict("User name already in use");
    user.userName = userName;
  }
  if (isActive !== undefined) {
    if (isSelf && !isActive) {
      throw ApiError.forbidden("You cannot deactivate your own account");
    }
    user.isActive = isActive;
  }

  if (commissionAccess !== undefined) {
    if (!isHod(user.role)) {
      throw ApiError.badRequest("Commission access can only be set for HOD users");
    }
    if (!canManageUser(actor.role, user.role) || isSelf) {
      throw ApiError.forbidden("You do not have permission to change commission access");
    }
    user.commissionAccess = commissionAccess;
  }

  const isNewHod = isHod(user.role) && !wasHod;
  const isReactivated = user.isActive && !wasActive;
  if (
    isHod(user.role) &&
    (departments !== undefined || isReactivated || isNewHod)
  ) {
    await assertNoOtherHod(user.departments, user._id);
  }
  await user.save();
  ApiResponse.success(res, null, "User updated");
});

export const deleteUser = asyncHandler(async (req, res) => {
  const actor = req.user;
  if (actor.role === ROLES.ADMIN) {
    throw ApiError.forbidden("Only superadmin can delete users");
  }
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound("User not found");

  if (user._id.equals(actor._id)) {
    throw ApiError.forbidden("You cannot delete your own account");
  }
  if (!canManageUser(actor.role, user.role)) {
    throw ApiError.forbidden("You do not have permission to delete this user");
  }

  await user.deleteOne();
  ApiResponse.success(res, null, "User deleted");
});

export const resetPassword = asyncHandler(async (req, res) => {
  const newPassword = await resetUserPassword(req.params.id, req.user);
  ApiResponse.success(
    res,
    { password: newPassword },
    "Password reset successfully",
  );
});
