import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  LayoutDashboard,
  Loader2,
  LogOut,
  MonitorCog,
  Moon,
  Search,
  Server,
  Settings as SettingsIcon,
  Sun,
  Users,
  Zap,
} from 'lucide-react';
import apiClient from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '@/lib/theme';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { useSocketContext } from '../socket/context';

const monitorNav = [
  { to: '/', icon: LayoutDashboard, label: 'Overview' },
  { to: '/activity', icon: Activity, label: 'Activity' },
  { to: '/stats', icon: BarChart3, label: 'Analytics' },
];

const exploreNav = [
  { to: '/search', icon: Search, label: 'Search' },
  { to: '/guilds', icon: Server, label: 'Servers' },
  { to: '/users', icon: Users, label: 'Users' },
  { to: '/setup', icon: MonitorCog, label: 'Setup' },
];

const systemNav = [{ to: '/settings', icon: SettingsIcon, label: 'Settings' }];

export function AppSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { status } = useSocketContext();
  const { setOpenMobile, isMobile } = useSidebar();
  const { status: authStatus, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const guildId = getGuildId(location.pathname);
  const [guildName, setGuildName] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!guildId) {
      setGuildName(null);
      return;
    }
    let cancelled = false;
    apiClient
      .get<{ name: string }>(`/guilds/${guildId}`)
      .then((res) => {
        if (!cancelled) setGuildName(res.data?.name ?? null);
      })
      .catch(() => {
        if (!cancelled) setGuildName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [guildId]);

  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [location.pathname, isMobile, setOpenMobile]);

  const isConnected = status === 'connected';
  const user = authStatus.user;
  const showLogout = authStatus.authEnabled && authStatus.authenticated;

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch (err) {
      console.error(err);
    } finally {
      setLoggingOut(false);
      navigate('/login', { replace: true });
    }
  };

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg">
              <Link to="/">
                <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <Server className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">Discord Logger</span>
                  <span className="truncate text-xs text-sidebar-foreground/60">
                    Self-bot dashboard
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Monitor</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {monitorNav.map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActivePath(location.pathname, item.to)}
                    tooltip={item.label}
                  >
                    <Link to={item.to}>
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Explore</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {exploreNav.map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActivePath(location.pathname, item.to)}
                    tooltip={item.label}
                  >
                    <Link to={item.to}>
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {guildId ? (
          <SidebarGroup>
            <SidebarGroupLabel>Current Guild</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild tooltip="Guild workspace">
                    <Link to={`/guilds/${guildId}`}>
                      <Server />
                      <span className="truncate">{guildName ?? `Guild ${guildId}`}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}

        <SidebarGroup className="mt-auto">
          <SidebarGroupContent>
            <SidebarMenu>
              {systemNav.map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActivePath(location.pathname, item.to)}
                    tooltip={item.label}
                  >
                    <Link to={item.to}>
                      <item.icon />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              tooltip={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          {showLogout ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                size="sm"
                tooltip="Sign out"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                aria-label="Sign out"
              >
                {loggingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
                <span className="truncate">
                  Sign out{user?.username ? ` (${user.username})` : ''}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}

          <SidebarMenuItem>
            <SidebarMenuButton size="lg" tooltip="Realtime capture">
              <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground">
                <Zap className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">Realtime capture</span>
                <span
                  className={`truncate text-xs ${
                    isConnected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-muted-foreground'
                  }`}
                >
                  {isConnected ? 'Connected' : statusLabel(status)}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

function isActivePath(pathname: string, to: string) {
  if (to === '/') {
    return pathname === '/';
  }
  return pathname === to || pathname.startsWith(`${to}/`);
}

function getGuildId(pathname: string) {
  const match = pathname.match(/^\/guilds\/([^/]+)/);
  return match?.[1] ?? null;
}

function statusLabel(status: string) {
  switch (status) {
    case 'connecting':
      return 'Connecting...';
    case 'reconnecting':
      return 'Reconnecting...';
    default:
      return 'Disconnected';
  }
}
