import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  IconButton,
  Tooltip,
} from '@mui/material';
import DashboardIcon from '@mui/icons-material/Dashboard';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import AssessmentIcon from '@mui/icons-material/Assessment';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import TerminalIcon from '@mui/icons-material/Terminal';
import CloseIcon from '@mui/icons-material/Close';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import WalletBalance from './WalletBalance/WalletBalance';
import WatchlistPanel from './WatchlistPanel/WatchlistPanel';
import MarketSummary from './MarketSummary/MarketSummary';
import { useMarketStream } from '../../context/MarketStreamContext';
import { usePaperTrading } from '../../context/PaperTradingContext';
import './Sidebar.css';

function getDotColor(connectionState) {
  if (connectionState === 'LIVE') return '#00e676';
  if (connectionState === 'REST_FALLBACK' || connectionState === 'BACKUP_EXCHANGE') return '#00e5ff';
  if (connectionState === 'CONNECTING' || connectionState === 'RECONNECTING') return '#ffab00';
  return '#ff3d00';
}

function Sidebar({
  viewMode,
  onViewModeChange,
  availableCoins,
  onCoinSelect,
  onCoinSelChange,
  currentSymbol,
  favorites,
  mobileMenuOpen,
  onMobileMenuClose,
}) {
  const { connectionState, activeProvider, measuredLatencyMs, lastUpdatedAt } = useMarketStream();
  const { openPositions } = usePaperTrading();

  const [isMobileView, setIsMobileView] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 900 : false
  );
  const [isCollapsed, setIsCollapsed] = useState(
    typeof window !== 'undefined' ? window.innerWidth >= 900 && window.innerWidth < 1280 : false
  );
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const mobile = w < 900;
      setIsMobileView(mobile);
      if (!mobile && !userToggled) {
        setIsCollapsed(w < 1280);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [userToggled]);

  const handleDesktopToggle = () => {
    if (!isMobileView) {
      setUserToggled(true);
      setIsCollapsed((prev) => !prev);
    }
  };

  const menuItems = [
    { name: 'Dashboard', icon: <DashboardIcon />, view: 'market' },
    { name: 'Analytics', icon: <AssessmentIcon />, view: 'analysis' },
    { name: 'Trade', icon: <CompareArrowsIcon />, view: 'calculator' },
    {
      name: 'Portfolio',
      icon: <AccountBalanceWalletIcon />,
      view: 'portfolio',
      badgeCount: openPositions.length,
    },
  ];

  const showExpandedContent = isMobileView || !isCollapsed;
  const dotColor = getDotColor(connectionState);
  const latencySuffix = measuredLatencyMs !== null ? ` (${measuredLatencyMs}ms)` : '';
  const statusSummary = `${connectionState} • ${activeProvider}${latencySuffix}`;
  const fullTooltip = `${statusSummary}${
    lastUpdatedAt ? ` • Updated ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ''
  }`;

  return (
    <Box
      className={`sidebar-container ${!isMobileView && isCollapsed ? 'collapsed' : ''} ${
        mobileMenuOpen ? 'mobile-open' : ''
      }`}
    >
      {/* Top Header */}
      <Box
        className="sidebar-header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: !isMobileView && isCollapsed ? 'center' : 'space-between',
          width: '100%',
          px: !isMobileView && isCollapsed ? 1 : 2,
          mb: 1.5,
          flexShrink: 0,
        }}
      >
        <Box
          className="sidebar-logo"
          onClick={handleDesktopToggle}
          title={!isMobileView ? (isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar') : ''}
        >
          <TerminalIcon
            className="logo-icon-svg"
            sx={{
              fontSize: '1.45rem',
              color: '#00e5ff',
              filter: 'drop-shadow(0 0 6px rgba(0, 229, 255, 0.4))',
              transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
            }}
          />
          {showExpandedContent && (
            <Typography variant="h6" className="logo-text">
              TERMINAL
            </Typography>
          )}
        </Box>

        {/* Desktop Collapse/Expand Button */}
        {!isMobileView && !isCollapsed && (
          <IconButton
            size="small"
            onClick={handleDesktopToggle}
            title="Collapse Sidebar"
            sx={{
              color: 'text.secondary',
              p: 0.4,
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '6px',
              '&:hover': { color: '#00e5ff', borderColor: 'rgba(0,229,255,0.3)' },
            }}
          >
            <ChevronLeftIcon sx={{ fontSize: '1.1rem' }} />
          </IconButton>
        )}

        {/* Mobile Close Drawer Button */}
        {isMobileView && (
          <IconButton
            onClick={onMobileMenuClose}
            aria-label="close navigation drawer"
            sx={{
              color: 'text.secondary',
              p: 0.5,
              '&:hover': { color: '#00e5ff' },
            }}
          >
            <CloseIcon sx={{ fontSize: '1.35rem' }} />
          </IconButton>
        )}
      </Box>

      {/* Expand rail button when collapsed on desktop */}
      {!isMobileView && isCollapsed && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1, flexShrink: 0 }}>
          <IconButton
            size="small"
            onClick={handleDesktopToggle}
            title="Expand Sidebar"
            sx={{
              color: 'text.secondary',
              p: 0.35,
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '6px',
              '&:hover': { color: '#00e5ff', borderColor: 'rgba(0,229,255,0.3)' },
            }}
          >
            <ChevronRightIcon sx={{ fontSize: '1rem' }} />
          </IconButton>
        </Box>
      )}

      {/* Navigation Links */}
      <List className="sidebar-menu" sx={{ flexGrow: 0, flexShrink: 0, mb: 1.5 }}>
        {menuItems.map((item) => {
          const isActive = viewMode === item.view;
          const itemNode = (
            <ListItem
              component="div"
              key={item.name}
              className={`sidebar-item ${isActive ? 'active' : ''}`}
              onClick={() => {
                onViewModeChange(item.view);
                if (isMobileView && onMobileMenuClose) onMobileMenuClose();
              }}
              sx={{ cursor: 'pointer' }}
            >
              <ListItemIcon className="sidebar-item-icon">{item.icon}</ListItemIcon>
              {showExpandedContent && (
                <ListItemText
                  primary={item.name}
                  primaryTypographyProps={{
                    className: 'sidebar-item-text',
                  }}
                />
              )}
              {showExpandedContent && item.badgeCount > 0 && (
                <Box
                  component="span"
                  sx={{
                    px: 0.7,
                    py: 0.1,
                    borderRadius: '99px',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    fontFamily: "'JetBrains Mono', monospace",
                    bgcolor: 'rgba(0, 229, 255, 0.15)',
                    color: '#00e5ff',
                    border: '1px solid rgba(0, 229, 255, 0.3)',
                  }}
                >
                  {item.badgeCount}
                </Box>
              )}
              {isActive && <Box className="active-glow-bar" />}
            </ListItem>
          );

          return !showExpandedContent ? (
            <Tooltip key={item.name} title={item.name} placement="right" arrow>
              {itemNode}
            </Tooltip>
          ) : (
            itemNode
          );
        })}
      </List>

      {/* Scrollable Middle Widgets (Paper Wallet + Market Pulse + Starred Watchlist) */}
      {showExpandedContent && (
        <Box
          className="sidebar-widgets-scroll"
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            gap: 1.5,
            px: 2,
            pb: 1.5,
          }}
        >
          <WalletBalance
            isActive={viewMode === 'portfolio'}
            onOpenPortfolio={() => {
              onViewModeChange('portfolio');
              if (isMobileView && onMobileMenuClose) onMobileMenuClose();
            }}
          />
          <MarketSummary />
          <WatchlistPanel
            availableCoins={availableCoins}
            onCoinSelect={(coin) => {
              onCoinSelect(coin);
              if (isMobileView && onMobileMenuClose) onMobileMenuClose();
            }}
            onCoinSelChange={onCoinSelChange}
            currentSymbol={currentSymbol}
            favorites={favorites}
          />
        </Box>
      )}

      {/* Footer Network Status */}
      {showExpandedContent ? (
        <Tooltip title={fullTooltip} placement="top" arrow>
          <Box className="sidebar-footer" sx={{ mx: 2, mt: 'auto', flexShrink: 0 }}>
            <Typography variant="caption" className="footer-label">
              NETWORK STATUS
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.4, minWidth: 0 }}>
              <Box
                className="pulse-dot"
                sx={{
                  backgroundColor: `${dotColor} !important`,
                  boxShadow: `0 0 8px ${dotColor} !important`,
                  flexShrink: 0,
                }}
              />
              <Typography
                variant="caption"
                className="footer-status"
                sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {statusSummary}
              </Typography>
            </Box>
          </Box>
        </Tooltip>
      ) : (
        <Tooltip title={fullTooltip} placement="right" arrow>
          <Box sx={{ mt: 'auto', mb: 0.5, display: 'flex', justifyContent: 'center', flexShrink: 0 }}>
            <Box
              className="pulse-dot"
              sx={{
                backgroundColor: `${dotColor} !important`,
                boxShadow: `0 0 8px ${dotColor} !important`,
              }}
            />
          </Box>
        </Tooltip>
      )}
    </Box>
  );
}

export default Sidebar;
