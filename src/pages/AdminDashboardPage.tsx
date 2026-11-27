import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Coins,
  Globe,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  Loader2,
  Menu,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { AdminAuditLogsPanel } from '../components/dashboard/AdminAuditLogsPanel';
import { AdminEmployeesPanel } from '../components/dashboard/AdminEmployeesPanel';
import { AdminWebsiteEditorPanel } from '../components/dashboard/AdminWebsiteEditorPanel';
import { DashboardCharts } from '../components/dashboard/DashboardCharts';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
import { uploadStoreProductImage } from '../services/storage';
import {
  adminListEmployees,
  DEFAULT_SETTINGS_BUNDLE,
  getAdminStoreSettings,
  getSiteVisitsForAdmin,
  listWorkSessions,
} from '../services/storeManagement';
import {
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  subscribeToStoreOrdersRealtime,
  type StoreOrder,
} from '../services/storeOrders';
import {
  calculateDiscountPercentage,
  createStoreProduct,
  deleteStoreProduct,
  formatUsdPrice,
  getStoreProducts,
  updateStoreProduct,
  type StoreProductInput,
} from '../services/storeProducts';
import type {
  EmployeeAccount,
  SiteVisitRecord,
  StaffWorkSession,
  StoreOrderEvent,
  StorePlatform,
  StoreProduct,
  StoreProductType,
  StoreSettingsBundle,
} from '../types/database';

export type AdminSection =
  | 'overview'
  | 'payment_verification'
  | 'shipping_orders'
  | 'refund_requests'
  | 'support_tickets'
  | 'orders'
  | 'products'
  | 'add_product'
  | 'customers'
  | 'employees'
  | 'audit_logs'
  | 'analytics'
  | 'website_editor'
  | 'settings';

interface AdminDashboardPageProps {
  onBack: () => void;
  onOpenAuth?: () => void;
  initialSection?: AdminSection;
}

const SIDEBAR_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'payment_verification', label: 'Payment Queue', icon: ShieldCheck },
  { id: 'shipping_orders', label: 'Shipping Queue', icon: Truck },
  { id: 'refund_requests', label: 'Refund Requests', icon: RotateCcw },
  { id: 'support_tickets', label: 'Support Tickets', icon: MessageSquare },
  { id: 'orders', label: 'Orders', icon: ShoppingBag },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'add_product', label: 'Add Product', icon: Plus },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'employees', label: 'Employees', icon: UserCheck },
  { id: 'audit_logs', label: 'Audit Logs', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'website_editor', label: 'Website Editor', icon: Globe },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const EMPTY_PRODUCT_FORM = {
  name: '',
  description: '',
  product_type: 'coins' as StoreProductType,
  platform: 'android' as StorePlatform,
  image_url: '',
  coin_amount: '',
  original_price: '',
  current_price: '',
  discount_percentage: '',
  is_active: true,
  display_order: '0',
};

export function AdminDashboardPage({
  onBack,
  onOpenAuth,
  initialSection = 'overview',
}: AdminDashboardPageProps) {
  const { user, isAdmin, profile } = useAuth();
  const [section, setSection] = useState<AdminSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [events, setEvents] = useState<StoreOrderEvent[]>([]);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [visits, setVisits] = useState<SiteVisitRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Product Management State
  const [productFilter, setProductFilter] = useState<'all' | StoreProductType>(
    'all'
  );
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productForm, setProductForm] = useState(EMPTY_PRODUCT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);
  const [uploadingProductImg, setUploadingProductImg] = useState(false);
  const productFileRef = useRef<HTMLInputElement>(null);

  const loadAllAdminData = useCallback(async () => {
    if (!user || !isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [
        ordersData,
        eventsData,
        productsData,
        employeesData,
        sessionsData,
        visitsData,
        settingsData,
      ] = await Promise.all([
        listStoreOrdersForStaff().catch(() => [] as StoreOrder[]),
        listStoreOrderEvents().catch(() => [] as StoreOrderEvent[]),
        getStoreProducts({ includeInactive: true }).catch(
          () => [] as StoreProduct[]
        ),
        adminListEmployees().catch(() => [] as EmployeeAccount[]),
        listWorkSessions().catch(() => [] as StaffWorkSession[]),
        getSiteVisitsForAdmin().catch(() => [] as SiteVisitRecord[]),
        getAdminStoreSettings(),
      ]);
      setOrders(ordersData);
      setEvents(eventsData);
      setProducts(productsData);
      setEmployees(employeesData);
      setSessions(sessionsData);
      setVisits(visitsData);
      setSettings(settingsData);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load admin dashboard.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    void loadAllAdminData();
  }, [loadAllAdminData]);

  useEffect(() => {
    if (!isAdmin) return;
    return subscribeToStoreOrdersRealtime(() => {
      void listStoreOrdersForStaff()
        .then(setOrders)
        .catch(() => {});
    });
  }, [isAdmin]);

  // Computed Analytics Metrics (Database-backed, real data only)
  const metrics = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);

    const visitorsToday = visits.filter((v) => v.visit_date === todayIso).length;
    const totalVisitors = new Set(visits.map((v) => v.visitor_key)).size;

    const completedOrdersList = orders.filter((o) => o.status === 'completed');
    const uniqueCustomersSet = new Set(
      completedOrdersList.map((o) =>
        o.customer_user_id
          ? `u:${o.customer_user_id}`
          : o.customer_email
            ? `e:${o.customer_email.toLowerCase()}`
            : `p:${o.sender_phone}`
      )
    );

    const todaysOrders = orders.filter(
      (o) => o.created_at.slice(0, 10) === todayIso
    ).length;
    const totalOrders = orders.length;
    const completedOrders = completedOrdersList.length;
    const pendingOrders = orders.filter(
      (o) =>
        o.status === 'verifying_payment' ||
        o.status === 'payment_confirmed' ||
        o.status === 'awaiting_code' ||
        o.status === 'verifying_code' ||
        o.status === 'processing'
    ).length;
    const refundRequestedOrders = orders.filter(
      (o) =>
        o.status === 'refund_requested' || o.status === 'refund_not_completed'
    ).length;
    const refundedOrders = orders.filter(
      (o) => o.status === 'refund_completed'
    ).length;
    const failedOrders = orders.filter(
      (o) =>
        o.status === 'payment_not_verified' || o.status === 'code_not_verified'
    ).length;

    const todaysRevenue = completedOrdersList
      .filter(
        (o) => (o.completed_at ?? o.updated_at).slice(0, 10) === todayIso
      )
      .reduce((sum, o) => sum + o.expected_price, 0);
    const totalRevenue = completedOrdersList.reduce(
      (sum, o) => sum + o.expected_price,
      0
    );

    return {
      visitorsToday,
      totalVisitors,
      totalCustomers: uniqueCustomersSet.size,
      todaysOrders,
      totalOrders,
      completedOrders,
      pendingOrders,
      refundRequestedOrders,
      refundedOrders,
      failedOrders,
      todaysRevenue,
      totalRevenue,
    };
  }, [orders, visits]);

  // Distinct Customers Derived Exclusively from Completed Purchases
  const completedCustomers = useMemo(() => {
    const grouped = new Map<
      string,
      {
        key: string;
        email: string;
        phone: string;
        playerId: string;
        ordersCount: number;
        totalSpent: number;
        lastOrderAt: string;
      }
    >();

    for (const order of orders) {
      if (order.status !== 'completed') continue;
      const key = order.customer_user_id
        ? `u:${order.customer_user_id}`
        : order.customer_email
          ? `e:${order.customer_email.toLowerCase()}`
          : `p:${order.sender_phone}`;

      const prev = grouped.get(key);
      if (!prev) {
        grouped.set(key, {
          key,
          email: order.customer_email ?? '—',
          phone: order.sender_phone,
          playerId: order.player_id ?? '—',
          ordersCount: 1,
          totalSpent: order.expected_price,
          lastOrderAt: order.completed_at ?? order.updated_at,
        });
      } else {
        prev.ordersCount += 1;
        prev.totalSpent += order.expected_price;
        if (order.customer_email && prev.email === '—') {
          prev.email = order.customer_email;
        }
        if (order.player_id && prev.playerId === '—') {
          prev.playerId = order.player_id;
        }
        const ts = order.completed_at ?? order.updated_at;
        if (ts > prev.lastOrderAt) prev.lastOrderAt = ts;
      }
    }

    return Array.from(grouped.values()).sort(
      (a, b) =>
        new Date(b.lastOrderAt).getTime() - new Date(a.lastOrderAt).getTime()
    );
  }, [orders]);

  // Strict Role Gate — Deny Unauthorized Access Even on Direct URL Entry
  if (!user || !isAdmin) {
    return (
      <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 max-w-md mx-auto">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <h1 className="font-display text-lg font-bold text-[#111827]">
            {!user ? 'Administrator Sign In Required' : 'Administrator Access Denied'}
          </h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {!user
              ? 'Sign in with your authorized SOMPLAY Administrator email and password to continue.'
              : 'This dashboard is restricted to the authorized SOMPLAY Administrator account.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {!user && onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[40px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold transition-colors"
              >
                Log In
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className={`min-h-[40px] px-5 rounded-full text-xs font-bold transition-colors ${
                !user && onOpenAuth
                  ? 'border border-black/[0.12] bg-white text-[#111827] hover:bg-[#F3F4F6]'
                  : 'bg-[#D90429] text-white'
              }`}
            >
              Back to SOMPLAY
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Product Form Handlers
  const startEditProduct = (product: StoreProduct) => {
    setEditingProductId(product.id);
    setProductForm({
      name: product.name,
      description: product.description ?? '',
      product_type: product.product_type,
      platform: product.platform,
      image_url: product.image_url,
      coin_amount:
        product.coin_amount !== null ? String(product.coin_amount) : '',
      original_price:
        product.original_price !== null ? String(product.original_price) : '',
      current_price: String(product.current_price),
      discount_percentage:
        product.discount_percentage !== null
          ? String(product.discount_percentage)
          : '',
      is_active: product.is_active,
      display_order: String(product.display_order),
    });
    setError(null);
    setNotice(null);
    setSection('add_product');
  };

  const handleUploadProductImage = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProductImg(true);
    setError(null);
    try {
      const url = await uploadStoreProductImage(user.id, file);
      setProductForm((prev) => ({ ...prev, image_url: url }));
      setNotice('Product image uploaded.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to upload product image.'
      );
    } finally {
      setUploadingProductImg(false);
      if (productFileRef.current) productFileRef.current.value = '';
    }
  };

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProduct(true);
    setError(null);
    setNotice(null);
    try {
      const currentPriceNum = Number(productForm.current_price);
      if (!Number.isFinite(currentPriceNum) || currentPriceNum < 0) {
        throw new Error('Enter a valid price in USD.');
      }
      const originalPriceNum =
        productForm.original_price.trim() !== ''
          ? Number(productForm.original_price)
          : null;
      const coinAmountNum =
        productForm.coin_amount.trim() !== ''
          ? Math.floor(Number(productForm.coin_amount))
          : null;
      const discountPctNum =
        productForm.discount_percentage.trim() !== ''
          ? Number(productForm.discount_percentage)
          : calculateDiscountPercentage(originalPriceNum, currentPriceNum);

      const payload: StoreProductInput = {
        name: productForm.name.trim(),
        description: productForm.description.trim(),
        product_type: productForm.product_type,
        platform: productForm.platform,
        image_url: productForm.image_url.trim(),
        coin_amount: coinAmountNum,
        original_price: originalPriceNum,
        current_price: currentPriceNum,
        discount_percentage: discountPctNum,
        is_active: productForm.is_active,
        display_order: Number(productForm.display_order) || 0,
      };

      if (editingProductId) {
        await updateStoreProduct(editingProductId, payload);
        setNotice('Product updated.');
      } else {
        await createStoreProduct(user.id, payload);
        setNotice('Product added.');
      }

      setEditingProductId(null);
      setProductForm(EMPTY_PRODUCT_FORM);
      await loadAllAdminData();
      setSection('products');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save product.'
      );
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductActive = async (product: StoreProduct) => {
    try {
      await updateStoreProduct(product.id, {
        name: product.name,
        description: product.description,
        product_type: product.product_type,
        platform: product.platform,
        image_url: product.image_url,
        coin_amount: product.coin_amount,
        original_price: product.original_price,
        current_price: product.current_price,
        discount_percentage: product.discount_percentage,
        is_active: !product.is_active,
        display_order: product.display_order,
      });
      await loadAllAdminData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update product status.'
      );
    }
  };

  const handleDeleteProduct = async (product: StoreProduct) => {
    try {
      await deleteStoreProduct(product.id);
      setNotice(`Deleted "${product.name}".`);
      await loadAllAdminData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to delete product.'
      );
    }
  };

  const visibleProducts =
    productFilter === 'all'
      ? products
      : products.filter((p) => p.product_type === productFilter);

  const selectSection = (s: AdminSection) => {
    if (s === 'add_product' && section !== 'add_product') {
      setEditingProductId(null);
      setProductForm(EMPTY_PRODUCT_FORM);
    }
    setSection(s);
    setMobileMenuOpen(false);
  };

  return (
    <div className="w-full flex-1 flex flex-col lg:flex-row gap-4 px-3 md:px-0 py-3.5 md:py-5">
      {/* Desktop / Tablet Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 bg-white rounded-2xl border border-black/[0.06] p-3 h-fit sticky top-4 space-y-1">
        <div className="px-2.5 py-2 mb-1 border-b border-black/[0.06]">
          <p className="font-display text-sm font-extrabold text-[#111827]">
            SOMPLAY Admin
          </p>
          <p className="text-[11px] text-[#6B7280] truncate">
            {profile?.full_name || profile?.username}
          </p>
        </div>

        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className={`w-full min-h-[38px] px-3 rounded-xl flex items-center gap-2.5 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#D90429] text-white'
                  : 'text-[#374151] hover:bg-[#F3F4F6]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={onBack}
            className="w-full min-h-[38px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Store</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 space-y-4">
        {/* Top Bar (Mobile Menu Trigger + Current Section Title) */}
        <div className="bg-white rounded-2xl border border-black/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open Admin Menu"
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] flex items-center justify-center text-[#111827]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Store"
              className="hidden sm:flex lg:hidden min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] items-center justify-center text-[#111827]"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="font-display text-base font-bold text-[#111827] truncate">
              {SIDEBAR_ITEMS.find((i) => i.id === section)?.label ??
                'Admin Dashboard'}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadAllAdminData()}
            className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Mobile Quick Sidebar Strip */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border shrink-0 ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
          >
            {notice}
          </div>
        )}

        {/* 1. OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {[
                ['Visitors Today', String(metrics.visitorsToday)],
                ['Total Visitors', String(metrics.totalVisitors)],
                ['Total Customers', String(metrics.totalCustomers)],
                ["Today's Orders", String(metrics.todaysOrders)],
                ['Total Orders', String(metrics.totalOrders)],
                ['Completed Orders', String(metrics.completedOrders)],
                ['Pending Orders', String(metrics.pendingOrders)],
                ['Refund Requests', String(metrics.refundRequestedOrders)],
                ['Confirmed Refunds', String(metrics.refundedOrders)],
                ['Verification Failed', String(metrics.failedOrders)],
                ["Today's Revenue", formatUsdPrice(metrics.todaysRevenue)],
                ['Total Revenue', formatUsdPrice(metrics.totalRevenue)],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="bg-white rounded-2xl border border-black/[0.06] p-3"
                >
                  <p className="text-[11px] text-[#6B7280] truncate">{label}</p>
                  <p className="font-display text-lg font-extrabold text-[#111827] mt-1 tabular-nums">
                    {val}
                  </p>
                </div>
              ))}
            </div>

            <DashboardCharts orders={orders} visits={visits} />
          </div>
        )}

        {/* PAYMENT VERIFICATION QUEUE (Migration 011) */}
        {section === 'payment_verification' && (
          <PaymentVerificationQueuePanel
            isAdmin
            employees={employees}
            onQueueMutated={loadAllAdminData}
          />
        )}

        {/* SHIPPING ORDERS QUEUE (Migration 011) */}
        {section === 'shipping_orders' && (
          <ShippingOrdersPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            onQueueMutated={loadAllAdminData}
          />
        )}

        {/* REFUND REQUESTS (Migration 011/012) */}
        {section === 'refund_requests' && (
          <RefundRequestsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            onQueueMutated={loadAllAdminData}
          />
        )}

        {/* SUPPORT TICKETS (Migration 011/012) */}
        {section === 'support_tickets' && (
          <SupportTicketsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            onQueueMutated={loadAllAdminData}
          />
        )}

        {/* SYSTEM AUDIT LOGS (Admin-only) */}
        {section === 'audit_logs' && <AdminAuditLogsPanel isAdmin />}

        {/* 2. ORDERS */}
        {section === 'orders' && (
          <StoreOrdersStaffPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            onOrdersChanged={setOrders}
          />
        )}

        {/* 3. PRODUCTS */}
        {section === 'products' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', 'All'],
                    ['discount', 'Discount'],
                    ['coins', 'Coins'],
                    ['player', 'Player'],
                  ] as Array<['all' | StoreProductType, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProductFilter(key)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      productFilter === key
                        ? 'bg-[#D90429] text-white'
                        : 'bg-[#F3F4F6] text-[#374151]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => selectSection('add_product')}
                className="min-h-[34px] px-3 rounded-lg bg-[#D90429] text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Product</span>
              </button>
            </div>

            {visibleProducts.length === 0 ? (
              <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center text-xs text-[#6B7280]">
                No products found in this category.
              </div>
            ) : (
              <div className="space-y-2">
                {visibleProducts.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white rounded-2xl border border-black/[0.06] p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-[#F8F9FA] border border-black/[0.05] flex items-center justify-center shrink-0 overflow-hidden">
                        {p.image_url ? (
                          <img
                            src={p.image_url}
                            alt={p.name}
                            className="w-full h-full object-contain p-1"
                          />
                        ) : p.product_type === 'discount' ? (
                          <Tag className="w-5 h-5 text-[#D90429]" />
                        ) : p.product_type === 'coins' ? (
                          <Coins className="w-5 h-5 text-[#D90429]" />
                        ) : (
                          <User className="w-5 h-5 text-[#D90429]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-[#111827] truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] text-[#6B7280] capitalize">
                          {p.product_type} · {p.platform} ·{' '}
                          <span className="font-bold text-[#D90429]">
                            {formatUsdPrice(p.current_price)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleProductActive(p)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border ${
                          p.is_active
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-gray-100 text-gray-600 border-gray-200'
                        }`}
                      >
                        {p.is_active ? 'Active' : 'Inactive'}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditProduct(p)}
                        aria-label={`Edit ${p.name}`}
                        className="min-h-[32px] min-w-[32px] rounded-lg border border-black/[0.1] flex items-center justify-center text-[#374151] hover:bg-[#F3F4F6]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProduct(p)}
                        aria-label={`Delete ${p.name}`}
                        className="min-h-[32px] min-w-[32px] rounded-lg border border-red-200 flex items-center justify-center text-[#B91C1C] hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. ADD PRODUCT */}
        {section === 'add_product' && (
          <form
            onSubmit={(e) => void handleSubmitProduct(e)}
            className="bg-white rounded-2xl border border-black/[0.06] p-4 sm:p-5 space-y-3.5"
          >
            <h2 className="font-display text-sm font-bold text-[#111827]">
              {editingProductId ? 'Edit Product' : 'Add New Product'}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={productForm.name}
                  onChange={(e) =>
                    setProductForm((f) => ({ ...f, name: e.target.value }))
                  }
                  placeholder="e.g. 550 Coins or Epic Player"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">Category</label>
                <select
                  value={productForm.product_type}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      product_type: e.target.value as StoreProductType,
                    }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] bg-white"
                >
                  <option value="discount">Discount</option>
                  <option value="coins">Coins</option>
                  <option value="player">Player</option>
                </select>
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={productForm.description}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      description: e.target.value,
                    }))
                  }
                  placeholder="Optional product description..."
                  className="w-full p-3 rounded-xl border border-black/[0.1]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Price (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={productForm.current_price}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      current_price: e.target.value,
                    }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Original Price (for Discount strikethrough)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={productForm.original_price}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      original_price: e.target.value,
                    }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">Platform</label>
                <select
                  value={productForm.platform}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      platform: e.target.value as StorePlatform,
                    }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] bg-white"
                >
                  <option value="android">Android</option>
                  <option value="ios">iOS</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Coin Amount (optional)
                </label>
                <input
                  type="number"
                  min="1"
                  value={productForm.coin_amount}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      coin_amount: e.target.value,
                    }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1]"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  Product Image
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={productFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => void handleUploadProductImage(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingProductImg}
                    onClick={() => productFileRef.current?.click()}
                    className="min-h-[40px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] font-semibold inline-flex items-center gap-1.5"
                  >
                    <ImageIcon className="w-4 h-4 text-[#D90429]" />
                    <span>
                      {uploadingProductImg ? 'Uploading...' : 'Upload Image'}
                    </span>
                  </button>
                  <input
                    type="url"
                    value={productForm.image_url}
                    onChange={(e) =>
                      setProductForm((f) => ({
                        ...f,
                        image_url: e.target.value,
                      }))
                    }
                    placeholder="Or paste image URL"
                    className="flex-1 min-h-[40px] px-3 rounded-xl border border-black/[0.1]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 font-semibold text-[#374151] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.is_active}
                    onChange={(e) =>
                      setProductForm((f) => ({
                        ...f,
                        is_active: e.target.checked,
                      }))
                    }
                    className="accent-[#D90429]"
                  />
                  <span>Active (Visible in Store)</span>
                </label>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                disabled={savingProduct}
                className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingProduct && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {editingProductId ? 'Update Product' : 'Create Product'}
                </span>
              </button>
              {editingProductId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProductId(null);
                    setProductForm(EMPTY_PRODUCT_FORM);
                  }}
                  className="min-h-[42px] px-4 rounded-xl border border-black/[0.1] text-xs font-semibold text-[#374151]"
                >
                  Cancel Edit
                </button>
              )}
            </div>
          </form>
        )}

        {/* 5. CUSTOMERS (Only completed buyers, never unpurchased visitors) */}
        {section === 'customers' && (
          <div className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
            <div className="p-4 border-b border-black/[0.06] flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Verified Customers ({completedCustomers.length})
                </h2>
                <p className="text-[11px] text-[#6B7280]">
                  Only includes customers with at least one completed order.
                </p>
              </div>
            </div>

            {completedCustomers.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B7280]">
                No completed customer purchases yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F9FAFB] text-[#6B7280] border-b border-black/[0.06]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Sender Phone</th>
                      <th className="px-4 py-2.5 font-semibold">Email</th>
                      <th className="px-4 py-2.5 font-semibold">Player ID</th>
                      <th className="px-4 py-2.5 font-semibold">Orders</th>
                      <th className="px-4 py-2.5 font-semibold">Total Spent</th>
                      <th className="px-4 py-2.5 font-semibold">Last Purchase</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {completedCustomers.map((c) => (
                      <tr key={c.key}>
                        <td className="px-4 py-2.5 font-mono font-bold text-[#111827]">
                          {c.phone}
                        </td>
                        <td className="px-4 py-2.5 text-[#374151]">{c.email}</td>
                        <td className="px-4 py-2.5 font-mono text-[#374151]">
                          {c.playerId}
                        </td>
                        <td className="px-4 py-2.5 font-bold tabular-nums">
                          {c.ordersCount}
                        </td>
                        <td className="px-4 py-2.5 font-bold text-[#16A34A] tabular-nums">
                          {formatUsdPrice(c.totalSpent)}
                        </td>
                        <td className="px-4 py-2.5 text-[#6B7280]">
                          {new Date(c.lastOrderAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 6. EMPLOYEES */}
        {section === 'employees' && (
          <AdminEmployeesPanel
            employees={employees}
            orders={orders}
            events={events}
            sessions={sessions}
            onRefresh={loadAllAdminData}
          />
        )}

        {/* 7. ANALYTICS */}
        {section === 'analytics' && (
          <div className="space-y-4">
            <DashboardCharts orders={orders} visits={visits} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  Completed Revenue by Wallet
                </h3>
                {orders.filter((o) => o.status === 'completed').length === 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    No completed wallet transactions yet.
                  </p>
                ) : (
                  (['Golis Sahal', 'Hormuud EVC Plus', 'ZAAD Dollar'] as const).map(
                    (wName) => {
                      const walletOrders = orders.filter(
                        (o) =>
                          o.status === 'completed' && o.wallet_name === wName
                      );
                      const sum = walletOrders.reduce(
                        (a, o) => a + o.expected_price,
                        0
                      );
                      return (
                        <div
                          key={wName}
                          className="flex items-center justify-between text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                        >
                          <span className="font-medium text-[#374151]">
                            {wName} ({walletOrders.length})
                          </span>
                          <span className="font-bold text-[#111827] tabular-nums">
                            {formatUsdPrice(sum)}
                          </span>
                        </div>
                      );
                    }
                  )
                )}
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  Visitor-to-Customer Conversion
                </h3>
                <p className="text-xs text-[#6B7280]">
                  Unique Visitors:{' '}
                  <span className="font-bold text-[#111827]">
                    {metrics.totalVisitors}
                  </span>{' '}
                  · Completed Customers:{' '}
                  <span className="font-bold text-[#16A34A]">
                    {metrics.totalCustomers}
                  </span>
                </p>
                <p className="font-display text-2xl font-extrabold text-[#D90429] tabular-nums">
                  {metrics.totalVisitors > 0
                    ? `${(
                        (metrics.totalCustomers / metrics.totalVisitors) *
                        100
                      ).toFixed(1)}%`
                    : '0.0%'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 8. WEBSITE EDITOR */}
        {section === 'website_editor' && (
          <AdminWebsiteEditorPanel
            mode="website_editor"
            userId={user.id}
            isAdmin={isAdmin}
            settings={settings}
            onSaved={setSettings}
          />
        )}

        {/* 9. SETTINGS */}
        {section === 'settings' && (
          <AdminWebsiteEditorPanel
            mode="settings"
            userId={user.id}
            isAdmin={isAdmin}
            settings={settings}
            onSaved={setSettings}
          />
        )}
      </div>

      {/* Mobile Full Drawer Navigation */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-black/45 flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-64 bg-white h-full p-4 space-y-1.5 overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-black/[0.06]">
              <p className="font-display text-sm font-extrabold text-[#111827]">
                SOMPLAY Admin
              </p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {SIDEBAR_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`w-full min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-xs font-bold ${
                    active
                      ? 'bg-[#D90429] text-white'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <div className="pt-3 mt-3 border-t border-black/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onBack();
                }}
                className="w-full min-h-[40px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Store</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
