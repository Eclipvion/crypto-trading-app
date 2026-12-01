/**
 * Price, 24h %, RSI & Volume Breakout Alerts Manager Modal (AlertsModal.js)
 * - Displays live Backend Online vs Standalone In-Tab status + required honest runtime disclosure
 * - 1-Click Closed-Tab VAPID Web Push subscription (when Backend is active) & Browser Notification opt-in
 * - Supports creating, pausing/re-arming, and deleting all 7 canonical alert condition types
 */
import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  Box,
  Typography,
  TextField,
  Autocomplete,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Button,
  IconButton,
  Chip,
  Switch,
  Alert,
  Tooltip,
  Tabs,
  Tab,
} from '@mui/material';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import CloseIcon from '@mui/icons-material/Close';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ReplayIcon from '@mui/icons-material/Replay';
import CloudDoneIcon from '@mui/icons-material/CloudDone';
import TabIcon from '@mui/icons-material/Tab';
import BoltIcon from '@mui/icons-material/Bolt';
import { useMarketStream } from '../../context/MarketStreamContext';
import {
  useAlerts,
  ALERT_CONDITION_META,
  formatAlertConditionSummary,
} from '../../context/AlertsContext';
import { getCachedScreenerIndicator } from '../../services/screenerClient';

function fmtSmartPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '0.00';
  if (num >= 1000) {
    return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (num >= 1) return num.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00');
  if (num >= 0.01) return num.toFixed(6).replace(/0+$/, '');
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(num)));
  const prec = Math.min(leadingZeros + 4, 12);
  return num.toFixed(prec).replace(/0+$/, '');
}

function deriveDefaultThreshold(conditionType, liveTicker) {
  const price = Number(liveTicker?.price || 0);
  if (conditionType === 'price_above') {
    if (price <= 0) return '';
    const target = price * 1.02;
    return price >= 10 ? target.toFixed(2) : fmtSmartPrice(target).replace(/,/g, '');
  }
  if (conditionType === 'price_below') {
    if (price <= 0) return '';
    const target = price * 0.98;
    return price >= 10 ? target.toFixed(2) : fmtSmartPrice(target).replace(/,/g, '');
  }
  if (conditionType === 'pct_rise' || conditionType === 'pct_drop') return '5';
  if (conditionType === 'rsi_below') return '30';
  if (conditionType === 'rsi_above') return '70';
  if (conditionType === 'volume_breakout') return '2';
  return '';
}

function AlertsModal({ selectedCoin, onSelectCoin }) {
  const { availableCoins, tickersMap } = useMarketStream();
  const {
    alerts,
    activeAlertsCount,
    isBackendOnline,
    webPushSubscribed,
    soundEnabled,
    setSoundEnabled,
    notificationPermission,
    requestBrowserNotificationPermission,
    enableClosedTabWebPush,
    createAlert,
    updateAlert,
    deleteAlert,
    isAlertsModalOpen,
    modalInitialSymbol,
    closeAlertsModal,
    testChime,
  } = useAlerts();

  const [coinObj, setCoinObj] = useState(null);
  const [conditionType, setConditionType] = useState('price_above');
  const [thresholdInput, setThresholdInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [filterTab, setFilterTab] = useState(0); // 0=All, 1=Active, 2=Triggered
  const [feedback, setFeedback] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  // Sync selected coin when modal opens
  useEffect(() => {
    if (!isAlertsModalOpen || !availableCoins || availableCoins.length === 0) return;
    const targetSym =
      modalInitialSymbol || selectedCoin?.symbol || 'BTCUSDT';
    const found =
      availableCoins.find((c) => c.symbol === targetSym) ||
      selectedCoin ||
      availableCoins[0];
    setCoinObj(found);
    const live = found ? tickersMap[found.symbol] : null;
    setThresholdInput(deriveDefaultThreshold(conditionType, live));
    setFeedback(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAlertsModalOpen, modalInitialSymbol]);

  const activeSym = coinObj?.symbol || selectedCoin?.symbol || 'BTCUSDT';
  const liveTicker = tickersMap[activeSym] || null;
  const cachedInd = getCachedScreenerIndicator(activeSym);

  const handleConditionChange = (nextCond) => {
    setConditionType(nextCond);
    setThresholdInput(deriveDefaultThreshold(nextCond, liveTicker));
  };

  const handleQuickPricePct = (pctOffset) => {
    if (!liveTicker || !(liveTicker.price > 0)) return;
    const nextPrice = liveTicker.price * (1 + pctOffset / 100);
    setConditionType(pctOffset >= 0 ? 'price_above' : 'price_below');
    setThresholdInput(
      liveTicker.price >= 10
        ? nextPrice.toFixed(2)
        : fmtSmartPrice(nextPrice).replace(/,/g, '')
    );
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      await createAlert({
        symbol: activeSym,
        conditionType,
        threshold: conditionType === 'volume_breakout' ? Number(thresholdInput || 2) : Number(thresholdInput),
        timeframe: '1h',
        note: noteInput,
      });
      setNoteInput('');
      setFeedback({
        severity: 'success',
        message: `Alert armed for ${activeSym}!`,
      });
    } catch (err) {
      setFeedback({
        severity: 'error',
        message: err.message || 'Unable to create alert',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnablePush = async () => {
    setFeedback(null);
    setPushBusy(true);
    try {
      await enableClosedTabWebPush();
      setFeedback({
        severity: 'success',
        message: 'Closed-tab VAPID Web Push subscribed successfully!',
      });
    } catch (err) {
      setFeedback({
        severity: 'error',
        message: err.message || 'Failed to subscribe to Web Push',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleEnableBrowserNotif = async () => {
    setFeedback(null);
    const perm = await requestBrowserNotificationPermission();
    if (perm === 'granted') {
      setFeedback({
        severity: 'success',
        message: 'Browser notifications enabled for in-tab alerts!',
      });
    } else {
      setFeedback({
        severity: 'warning',
        message: `Browser notification permission state: ${perm}`,
      });
    }
  };

  const visibleAlerts = useMemo(() => {
    if (filterTab === 1) return alerts.filter((a) => a.active);
    if (filterTab === 2) return alerts.filter((a) => !a.active && a.triggeredCount > 0);
    return alerts;
  }, [alerts, filterTab]);

  const triggeredCount = useMemo(
    () => alerts.filter((a) => !a.active && a.triggeredCount > 0).length,
    [alerts]
  );

  return (
    <Dialog
      open={isAlertsModalOpen}
      onClose={closeAlertsModal}
      maxWidth="md"
      fullWidth
      PaperProps={{
        sx: {
          bgcolor: 'rgba(12, 16, 25, 0.97)',
          border: '1px solid rgba(0, 229, 255, 0.22)',
          borderRadius: '14px',
          backgroundImage: 'none',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.75)',
        },
      }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          pb: 1.25,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <NotificationsActiveIcon sx={{ color: '#00e5ff', fontSize: 21 }} />
          <Typography
            sx={{
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 800,
              fontSize: '1.02rem',
              letterSpacing: '0.6px',
              textTransform: 'uppercase',
            }}
          >
            Price, RSI &amp; Breakout Alerts
          </Typography>
          <Chip
            size="small"
            icon={
              isBackendOnline ? (
                <CloudDoneIcon sx={{ fontSize: '14px !important', color: '#00e676 !important' }} />
              ) : (
                <TabIcon sx={{ fontSize: '14px !important', color: '#00e5ff !important' }} />
              )
            }
            label={isBackendOnline ? 'BACKEND ONLINE' : 'STANDALONE IN-TAB ONLY'}
            sx={{
              height: 22,
              fontSize: '0.66rem',
              fontWeight: 800,
              color: isBackendOnline ? '#00e676' : '#00e5ff',
              bgcolor: isBackendOnline ? 'rgba(0,230,118,0.12)' : 'rgba(0,229,255,0.1)',
              borderColor: isBackendOnline ? 'rgba(0,230,118,0.35)' : 'rgba(0,229,255,0.3)',
            }}
          />
        </Box>

        <IconButton size="small" onClick={closeAlertsModal} sx={{ color: 'text.secondary' }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ pt: '16px !important', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* Honest Runtime & Push Disclosure Box */}
        <Box
          sx={{
            p: 1.5,
            borderRadius: '10px',
            bgcolor: 'rgba(6, 9, 15, 0.78)',
            border: '1px solid rgba(255, 171, 0, 0.28)',
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
          }}
        >
          <Typography
            variant="caption"
            sx={{
              color: '#f8fafc',
              fontSize: '0.76rem',
              lineHeight: 1.45,
            }}
          >
            <strong style={{ color: '#ffab00' }}>Runtime Disclosure: </strong>
            Closed-tab push alerts fire only while the local backend process is running. In standalone browser mode, alerts evaluate while this tab is open.
          </Typography>

          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={soundEnabled ? <VolumeUpIcon /> : <VolumeOffIcon />}
              onClick={() => setSoundEnabled((prev) => !prev)}
              sx={{ fontSize: '0.72rem', py: 0.35 }}
            >
              {soundEnabled ? 'Audio Chime: ON' : 'Audio Chime: MUTED'}
            </Button>

            <Button
              size="small"
              variant="outlined"
              onClick={testChime}
              sx={{ fontSize: '0.72rem', py: 0.35 }}
            >
              Test Chime
            </Button>

            {isBackendOnline ? (
              <Button
                size="small"
                variant={webPushSubscribed ? 'outlined' : 'contained'}
                disabled={pushBusy}
                onClick={handleEnablePush}
                sx={{
                  fontSize: '0.72rem',
                  py: 0.35,
                  ...(webPushSubscribed
                    ? { borderColor: 'rgba(0,230,118,0.45)', color: '#00e676' }
                    : {}),
                }}
              >
                {pushBusy
                  ? 'Subscribing…'
                  : webPushSubscribed
                  ? '✓ Closed-Tab Web Push Enabled'
                  : 'Enable Closed-Tab Web Push'}
              </Button>
            ) : (
              notificationPermission !== 'unsupported' && (
                <Button
                  size="small"
                  variant={notificationPermission === 'granted' ? 'outlined' : 'contained'}
                  onClick={handleEnableBrowserNotif}
                  sx={{
                    fontSize: '0.72rem',
                    py: 0.35,
                    ...(notificationPermission === 'granted'
                      ? { borderColor: 'rgba(0,230,118,0.45)', color: '#00e676' }
                      : {}),
                  }}
                >
                  {notificationPermission === 'granted'
                    ? '✓ Browser Notifications Active'
                    : 'Enable Browser Notifications'}
                </Button>
              )
            )}
          </Box>
        </Box>

        {feedback && (
          <Alert severity={feedback.severity} onClose={() => setFeedback(null)} sx={{ py: 0.25 }}>
            {feedback.message}
          </Alert>
        )}

        {/* Create Alert Form (MUI v7 CSS Grid) */}
        <Box
          component="form"
          onSubmit={handleCreate}
          sx={{
            p: 1.75,
            borderRadius: '12px',
            bgcolor: 'rgba(255, 255, 255, 0.02)',
            border: '1px solid rgba(255, 255, 255, 0.07)',
            display: 'flex',
            flexDirection: 'column',
            gap: 1.5,
          }}
        >
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 700,
                fontSize: '0.8rem',
                textTransform: 'uppercase',
                color: '#00e5ff',
                letterSpacing: '0.6px',
              }}
            >
              Create New Real-Time Alert
            </Typography>

            {liveTicker && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography
                  variant="caption"
                  sx={{ fontFamily: "'JetBrains Mono', monospace", color: '#f8fafc', fontWeight: 700 }}
                >
                  Live {activeSym}: ${fmtSmartPrice(liveTicker.price)} (
                  <span
                    style={{
                      color: liveTicker.priceChangePercent >= 0 ? '#00e676' : '#ff3d00',
                    }}
                  >
                    {liveTicker.priceChangePercent >= 0 ? '+' : ''}
                    {Number(liveTicker.priceChangePercent || 0).toFixed(2)}%
                  </span>
                  )
                </Typography>
                {cachedInd?.rsi14 !== null && cachedInd?.rsi14 !== undefined && (
                  <Chip
                    size="small"
                    label={`1h RSI: ${cachedInd.rsi14.toFixed(1)}`}
                    sx={{ height: 20, fontSize: '0.65rem' }}
                  />
                )}
              </Box>
            )}
          </Box>

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: '1fr',
                sm: 'repeat(2, minmax(0, 1fr))',
                md: '1.15fr 1.25fr 0.9fr 1.1fr',
              },
              gap: 1.25,
            }}
          >
            <Autocomplete
              size="small"
              options={availableCoins || []}
              value={coinObj}
              isOptionEqualToValue={(opt, val) => opt?.symbol === val?.symbol}
              getOptionLabel={(opt) => (opt ? `${opt.baseAsset}/USDT` : '')}
              onChange={(_, next) => {
                if (!next) return;
                setCoinObj(next);
                const nextLive = tickersMap[next.symbol];
                setThresholdInput(deriveDefaultThreshold(conditionType, nextLive));
              }}
              renderInput={(params) => <TextField {...params} label="USDT Pair" />}
            />

            <FormControl size="small" fullWidth>
              <InputLabel>Condition</InputLabel>
              <Select
                label="Condition"
                value={conditionType}
                onChange={(e) => handleConditionChange(e.target.value)}
              >
                {Object.entries(ALERT_CONDITION_META).map(([key, meta]) => (
                  <MenuItem key={key} value={key} sx={{ fontSize: '0.82rem' }}>
                    {meta.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <TextField
              size="small"
              label={
                conditionType === 'volume_breakout'
                  ? 'Vol Mult (x SMA20)'
                  : conditionType.startsWith('pct_')
                  ? '24h % Threshold'
                  : conditionType.startsWith('rsi_')
                  ? '1h RSI Level'
                  : 'Target Price ($)'
              }
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder={conditionType === 'volume_breakout' ? '2.0' : ''}
            />

            <TextField
              size="small"
              label="Note (Optional)"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="e.g. Breakout above R1"
            />
          </Box>

          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
                Quick Price Target:
              </Typography>
              {[-5, -2, -1, 1, 2, 5].map((pct) => (
                <Chip
                  key={pct}
                  size="small"
                  label={`${pct > 0 ? '+' : ''}${pct}%`}
                  clickable
                  onClick={() => handleQuickPricePct(pct)}
                  sx={{
                    height: 21,
                    fontSize: '0.65rem',
                    color: pct > 0 ? '#00e676' : '#ff3d00',
                    borderColor: pct > 0 ? 'rgba(0,230,118,0.28)' : 'rgba(255,61,0,0.28)',
                  }}
                />
              ))}
            </Box>

            <Button
              type="submit"
              variant="contained"
              disabled={submitting}
              startIcon={<BoltIcon />}
              sx={{ px: 2.5, py: 0.65, fontWeight: 800, fontSize: '0.78rem' }}
            >
              {submitting ? 'Saving…' : 'Create Alert'}
            </Button>
          </Box>
        </Box>

        {/* Active & Triggered Alerts List */}
        <Box>
          <Tabs
            value={filterTab}
            onChange={(_, v) => setFilterTab(v)}
            sx={{
              minHeight: 34,
              mb: 1,
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              '& .MuiTab-root': { minHeight: 34, fontSize: '0.76rem', fontWeight: 700 },
            }}
          >
            <Tab label={`All Alerts (${alerts.length})`} />
            <Tab label={`Active (${activeAlertsCount})`} />
            <Tab label={`Triggered (${triggeredCount})`} />
          </Tabs>

          <Box
            sx={{
              maxHeight: 280,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.85,
              pr: 0.5,
            }}
          >
            {visibleAlerts.length === 0 ? (
              <Box sx={{ py: 3, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">
                  No alerts in this view. Create a Price, 24h %, 1h RSI, or 1h Volume Breakout alert above.
                </Typography>
              </Box>
            ) : (
              visibleAlerts.map((alert) => {
                const live = tickersMap[alert.symbol];
                return (
                  <Box
                    key={alert.id}
                    sx={{
                      p: 1.2,
                      borderRadius: '10px',
                      bgcolor: alert.active
                        ? 'rgba(0, 229, 255, 0.04)'
                        : 'rgba(255, 255, 255, 0.02)',
                      border: `1px solid ${
                        alert.active ? 'rgba(0, 229, 255, 0.2)' : 'rgba(255, 255, 255, 0.06)'
                      }`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 1,
                    }}
                  >
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.3, minWidth: 0 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.8, flexWrap: 'wrap' }}>
                        <Chip
                          size="small"
                          label={alert.symbol.replace(/USDT$/, '/USDT')}
                          clickable
                          onClick={() => {
                            const found = (availableCoins || []).find(
                              (c) => c.symbol === alert.symbol
                            );
                            if (found && onSelectCoin) {
                              onSelectCoin(found);
                              closeAlertsModal();
                            }
                          }}
                          sx={{
                            height: 21,
                            fontWeight: 800,
                            fontSize: '0.68rem',
                            color: '#00e5ff',
                            borderColor: 'rgba(0,229,255,0.3)',
                          }}
                        />
                        <Typography
                          sx={{
                            fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            color: '#f8fafc',
                          }}
                        >
                          {formatAlertConditionSummary(alert)}
                        </Typography>
                        <Chip
                          size="small"
                          label={
                            alert.active
                              ? 'ARMED'
                              : alert.triggeredCount > 0
                              ? `TRIGGERED (${alert.triggeredCount}x)`
                              : 'PAUSED'
                          }
                          sx={{
                            height: 19,
                            fontSize: '0.6rem',
                            fontWeight: 800,
                            color: alert.active ? '#00e676' : '#ffab00',
                            borderColor: alert.active
                              ? 'rgba(0,230,118,0.35)'
                              : 'rgba(255,171,0,0.35)',
                          }}
                        />
                      </Box>

                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
                        {live ? `Live: $${fmtSmartPrice(live.price)} ` : ''}
                        {alert.note ? `• Note: "${alert.note}" ` : ''}
                        {alert.lastTriggerMessage ? `• Last: ${alert.lastTriggerMessage}` : ''}
                      </Typography>
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      {!alert.active && (
                        <Tooltip title="Re-arm Alert">
                          <Button
                            size="small"
                            variant="outlined"
                            startIcon={<ReplayIcon sx={{ fontSize: 14 }} />}
                            onClick={() => updateAlert(alert.id, { active: true })}
                            sx={{ py: 0.2, px: 0.9, fontSize: '0.68rem' }}
                          >
                            Re-arm
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip title={alert.active ? 'Pause Alert' : 'Activate Alert'}>
                        <Switch
                          size="small"
                          checked={Boolean(alert.active)}
                          onChange={(e) => updateAlert(alert.id, { active: e.target.checked })}
                        />
                      </Tooltip>
                      <Tooltip title="Delete Alert">
                        <IconButton
                          size="small"
                          onClick={() => deleteAlert(alert.id)}
                          sx={{ color: 'error.main', p: 0.5 }}
                        >
                          <DeleteOutlineIcon sx={{ fontSize: 18 }} />
                        </IconButton>
                      </Tooltip>
                    </Box>
                  </Box>
                );
              })
            )}
          </Box>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

export default AlertsModal;
