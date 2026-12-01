import {
  createBrowserRouter,
  isRouteErrorResponse,
  Link,
  Navigate,
  Outlet,
  useLocation,
  useRouteError,
} from "react-router";
import { AppLayout } from "@/components/layout/app-layout";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { RouteMessage } from "@/components/common/route-message";
import { ErrorState, LoadingState } from "@/components/common/page-states";
import { Button } from "@/components/ui/button";
import { restoreSession } from "@/features/auth/session";
import { useAuth } from "@/stores/auth";
import { protectedDestination, protectedPages } from "./navigation";

function SessionLoading() {
  return (
    <RouteMessage title="Checking session">
      <LoadingState>Please wait.</LoadingState>
    </RouteMessage>
  );
}

function SessionGate({ publicRoute = false }: { publicRoute?: boolean }) {
  const status = useAuth((state) => state.status);
  const location = useLocation();
  if (status === "loading") return <SessionLoading />;
  if (status === "unavailable") {
    return (
      <RouteMessage title="Session unavailable">
        <ErrorState>Could not check your session.</ErrorState>
        <Button onClick={() => void restoreSession()}>Try again</Button>
      </RouteMessage>
    );
  }
  if (publicRoute && status === "authenticated")
    return <Navigate to={protectedDestination(location.state?.from)} replace />;
  if (!publicRoute && status === "anonymous") {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  }
  return <Outlet />;
}

function NotFound() {
  return (
    <RouteMessage title="Page not found">
      <Link to="/">Go to home</Link>
    </RouteMessage>
  );
}

function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  return (
    <RouteMessage title="Could not open this page">
      <a href="/">Return to home</a>
    </RouteMessage>
  );
}

export const router = createBrowserRouter([
  {
    ErrorBoundary: RouteError,
    HydrateFallback: SessionLoading,
    children: [
      {
        Component: () => <SessionGate publicRoute />,
        children: [
          {
            path: "login",
            lazy: async () => ({
              Component: (await import("@/features/auth/login-page")).LoginPage,
            }),
          },
        ],
      },
      {
        Component: SessionGate,
        children: [
          {
            Component: AppLayout,
            children: [
              {
                index: true,
                lazy: async () => ({
                  Component: (
                    await import("@/features/dashboard/dashboard-page")
                  ).DashboardPage,
                }),
              },
              {
                path: "/products",
                lazy: async () => ({
                  Component: (
                    await import("@/features/inventory/products-page")
                  ).ProductsPage,
                }),
              },
              {
                path: "/products/:id",
                lazy: async () => ({
                  Component: (await import("@/features/inventory/product-details-page")).ProductDetailsPage,
                }),
              },
              {
                path: "/customers",
                lazy: async () => ({
                  Component: (await import("@/features/customers/customers-page")).CustomersPage,
                }),
              },
              {
                path: "/orders",
                lazy: async () => ({ Component: (await import("@/features/orders/order-list")).OrderHistoryPage }),
              },
              {
                path: "/billing",
                lazy: async () => ({ Component: (await import("@/features/orders/order-list")).BillingPage }),
              },
              {
                path: "/orders/:id/invoice",
                lazy: async () => ({ Component: (await import("@/features/orders/document/order-document-page")).OrderDocumentPage }),
              },
              ...([
                ["/orders/new", "NewOrderPage"],
                ["/orders/:id", "OrderDetailsPage"],
                ["/orders/:id/edit", "OrderEditPage"],
              ] as const).map(([path, component]) => ({
                path,
                lazy: async () => ({ Component: (await import("@/features/orders/order-pages"))[component] }),
              })),
              {
                path: "/stock-import",
                lazy: async () => ({ Component: (await import("@/features/stock-import/stock-import-page")).StockImportPage }),
              },
              {
                path: "/sync",
                lazy: async () => ({ Component: (await import("@/features/data-sync/data-sync-page")).DataSyncPage }),
              },
              ...protectedPages
                .filter(({ path }) => !["/", "/products", "/products/:id", "/customers", "/billing", "/stock-import", "/sync"].includes(path) && !path.startsWith("/orders"))
                .map(({ path, title }) => ({
                  path,
                  element: (
                    <PageContainer>
                      <PageHeader title={title} />
                    </PageContainer>
                  ),
                })),
            ],
          },
        ],
      },
      { path: "*", Component: NotFound },
    ],
  },
]);
