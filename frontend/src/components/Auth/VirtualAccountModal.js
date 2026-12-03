import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  Box,
  Typography,
  Tabs,
  Tab,
  TextField,
  Button,
  Alert,
  Chip,
  IconButton,
  Divider,
  CircularProgress,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import KeyIcon from '@mui/icons-material/Key';
import LogoutIcon from '@mui/icons-material/Logout';
import CloudDownloadIcon from '@mui/icons-material/CloudDownload';
import EclipvionLogo from '../Branding/EclipvionLogo';
import { useAuth } from '../../context/AuthContext';
import { usePaperTrading } from '../../context/PaperTradingContext';
import { exportAccountReport } from '../../utils/accountReportExporter';

const STARTING_BALANCE_PRESETS = [1000, 5000, 10000, 50000, 100000];

function VirtualAccountModal() {
  const {
    user,
    isAuthenticated,
    isAuthModalOpen,
    authModalInitialTab,
    closeAuthModal,
    register,
    verifyOtp,
    resendOtp,
    login,
    forgotPassword,
    resetPassword,
    logout,
  } = useAuth();

  const {
    storageMode,
    wallet,
    openPositions,
    openOrders,
    trades,
    equityCurve,
    stats,
    pushToast,
  } = usePaperTrading();

  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'verify' | 'reset'
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Login fields
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register fields
  const [regUsername, setRegUsername] = useState('');
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regBalance, setRegBalance] = useState('10000');

  // OTP Verification state
  const [pendingEmail, setPendingEmail] = useState('');
  const [pendingUsername, setPendingUsername] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [previewOtpCode, setPreviewOtpCode] = useState('');
  const [recoveryKeyIssued, setRecoveryKeyIssued] = useState('');
  const [copiedText, setCopiedText] = useState('');

  // Password Reset state
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetMethod, setResetMethod] = useState('otp'); // 'otp' | 'recovery'
  const [resetOtpSent, setResetOtpSent] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [resetRecoveryKey, setResetRecoveryKey] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');

  useEffect(() => {
    if (isAuthModalOpen) {
      setErrorMsg('');
      setInfoMsg('');
      if (!isAuthenticated) {
        setMode(authModalInitialTab === 'register' ? 'register' : 'login');
      }
    }
  }, [isAuthModalOpen, authModalInitialTab, isAuthenticated]);

  const handleCopy = (text, label) => {
    if (!text) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedText(label);
    setTimeout(() => setCopiedText(''), 2000);
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await login({
        identifier: loginId.trim(),
        password: loginPassword,
      });
      pushToast({
        severity: 'success',
        type: 'AUTH_LOGIN',
        message: `Signed in to Virtual Account @${res?.user?.username || loginId.trim()}`,
      });
      setLoginPassword('');
      closeAuthModal();
    } catch (err) {
      if (err?.verificationRequired) {
        setPendingEmail(err.email || loginId.trim());
        setPendingUsername(err.username || '');
        setPreviewOtpCode(err.verificationPreviewCode || '');
        setOtpCode('');
        setMode('verify');
        setInfoMsg('Enter your 6-digit verification code to activate your Virtual Account.');
      } else {
        setErrorMsg(err?.message || 'Sign in failed. Ensure backend server is running.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await register({
        username: regUsername.trim(),
        displayName: (regDisplayName || regUsername).trim(),
        email: regEmail.trim(),
        password: regPassword,
        startingBalanceUsdt: Number(regBalance) || 10000,
      });
      setPendingEmail(res?.user?.email || regEmail.trim());
      setPendingUsername(res?.user?.username || regUsername.trim());
      setPreviewOtpCode(res?.verificationPreviewCode || '');
      setRecoveryKeyIssued(res?.recoveryKey || '');
      setOtpCode('');
      setMode('verify');
      setInfoMsg('Account created in local SQLite! Verify the 6-digit security code below.');
    } catch (err) {
      setErrorMsg(err?.message || 'Registration failed. Ensure backend server is running.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtpSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await verifyOtp({
        email: pendingEmail,
        username: pendingUsername,
        code: otpCode.trim(),
      });
      pushToast({
        severity: 'success',
        type: 'AUTH_VERIFIED',
        message: `Virtual Account @${res?.user?.username} verified & activated!`,
      });
      setOtpCode('');
      setPreviewOtpCode('');
      closeAuthModal();
    } catch (err) {
      setErrorMsg(err?.message || 'Invalid 6-digit verification code');
    } finally {
      setBusy(false);
    }
  };

  const handleResendCode = async (purpose = 'signup_verify') => {
    setErrorMsg('');
    setBusy(true);
    try {
      const target = purpose === 'password_reset' ? resetIdentifier.trim() : pendingEmail;
      const res = await resendOtp({
        email: target,
        username: pendingUsername,
        purpose,
      });
      if (res?.verificationPreviewCode) {
        setPreviewOtpCode(res.verificationPreviewCode);
      }
      setInfoMsg('Fresh 6-digit verification code generated!');
    } catch (err) {
      setErrorMsg(err?.message || 'Could not resend verification code');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestResetOtp = async () => {
    if (!resetIdentifier.trim()) {
      setErrorMsg('Enter your registered email or username first');
      return;
    }
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await forgotPassword({ identifier: resetIdentifier.trim() });
      setResetOtpSent(true);
      setPreviewOtpCode(res?.verificationPreviewCode || '');
      setInfoMsg('6-digit password reset code issued!');
    } catch (err) {
      setErrorMsg(err?.message || 'Account not found');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPasswordSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await resetPassword({
        identifier: resetIdentifier.trim(),
        code: resetMethod === 'otp' ? resetCode.trim() : undefined,
        recoveryKey: resetMethod === 'recovery' ? resetRecoveryKey.trim() : undefined,
        newPassword: resetNewPassword,
      });
      pushToast({
        severity: 'success',
        type: 'AUTH_RESET',
        message: `Password updated — signed in as @${res?.user?.username}`,
      });
      setResetNewPassword('');
      setResetCode('');
      setResetRecoveryKey('');
      closeAuthModal();
    } catch (err) {
      setErrorMsg(err?.message || 'Password reset failed');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickReport = async (format) => {
    await exportAccountReport({
      format,
      range: 'all',
      storageMode,
      fallbackContext: {
        user,
        wallet,
        openPositions,
        openOrders,
        trades,
        equityCurve,
        stats,
      },
    });
  };

  return (
    <Dialog
      open={isAuthModalOpen}
      onClose={closeAuthModal}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          bgcolor: '#0D111A',
          border: '1px solid rgba(56, 189, 248, 0.42)',
          boxShadow: '0 16px 48px rgba(0, 0, 0, 0.65), 0 0 24px rgba(56, 189, 248, 0.16)',
          borderRadius: 3,
        },
      }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          pb: 1.25,
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <EclipvionLogo size={30} showBadge badgeText="PAPER" />
          <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
            <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
              Tab Session • 24/7 Backend SQLite DB (No Web Cache)
            </Typography>
          </Box>
        </Box>
        <IconButton size="small" onClick={closeAuthModal} sx={{ color: 'text.secondary' }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ pt: 2 }}>
        {errorMsg && (
          <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErrorMsg('')}>
            {errorMsg}
          </Alert>
        )}
        {infoMsg && (
          <Alert severity="info" sx={{ mb: 1.5 }} onClose={() => setInfoMsg('')}>
            {infoMsg}
          </Alert>
        )}

        {isAuthenticated ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 0.5 }}>
            <Box
              sx={{
                p: 2,
                borderRadius: 2,
                bgcolor: 'rgba(0, 230, 118, 0.06)',
                border: '1px solid rgba(0, 230, 118, 0.24)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1.5,
              }}
            >
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography sx={{ fontWeight: 800, fontSize: '1.05rem', color: '#f8fafc' }}>
                    {user.displayName || user.username}
                  </Typography>
                  <Chip
                    size="small"
                    label="VERIFIED OTP"
                    sx={{
                      height: 20,
                      fontSize: '0.64rem',
                      fontWeight: 800,
                      color: '#00e676',
                      bgcolor: 'rgba(0, 230, 118, 0.14)',
                    }}
                  />
                </Box>
                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                  @{user.username} • {user.email}
                </Typography>
              </Box>
              <Box sx={{ textAlign: 'right' }}>
                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                  LIVE VIRTUAL EQUITY
                </Typography>
                <Typography
                  sx={{
                    fontWeight: 800,
                    fontSize: '1.15rem',
                    color: '#00e5ff',
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  ${Number(wallet?.totalEquityUsdt || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
                DOWNLOAD ACCOUNT STATEMENT REPORT
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<CloudDownloadIcon />}
                  onClick={() => handleQuickReport('pdf')}
                >
                  PDF / Print Statement
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<CloudDownloadIcon />}
                  onClick={() => handleQuickReport('csv')}
                >
                  CSV Ledger
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<CloudDownloadIcon />}
                  onClick={() => handleQuickReport('json')}
                >
                  JSON Backup
                </Button>
              </Box>
            </Box>

            <Divider />

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                Closing the tab or signing out ends the UI session, while your open trades &amp; TP/SL keep running 24/7 in Backend SQLite!
              </Typography>
              <Button
                size="small"
                color="secondary"
                variant="outlined"
                startIcon={<LogoutIcon />}
                disabled={busy}
                onClick={async () => {
                  await logout();
                  pushToast({
                    severity: 'info',
                    type: 'AUTH_LOGOUT',
                    message: 'Session closed — your open trades continue running 24/7 in Backend SQLite DB',
                  });
                  closeAuthModal();
                }}
              >
                Log Out (End Session)
              </Button>
            </Box>
          </Box>
        ) : (
          <>
            {(mode === 'login' || mode === 'register') && (
              <Tabs
                value={mode === 'register' ? 1 : 0}
                onChange={(_, idx) => {
                  setErrorMsg('');
                  setInfoMsg('');
                  setMode(idx === 1 ? 'register' : 'login');
                }}
                sx={{ mb: 2, borderBottom: '1px solid rgba(255,255,255,0.08)' }}
              >
                <Tab label="Sign In" sx={{ fontWeight: 700 }} />
                <Tab label="Create Virtual Account" sx={{ fontWeight: 700 }} />
              </Tabs>
            )}

            {mode === 'login' && (
              <Box
                component="form"
                onSubmit={handleLoginSubmit}
                sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}
              >
                <TextField
                  size="small"
                  label="Email or Username"
                  placeholder="e.g. ali_trader or ali@example.com"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  required
                  fullWidth
                />
                <TextField
                  size="small"
                  type="password"
                  label="Password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                  fullWidth
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Button
                    size="small"
                    sx={{ color: 'var(--brand-sky)', fontSize: '0.78rem', fontWeight: 700 }}
                    onClick={() => {
                      setResetIdentifier(loginId);
                      setResetOtpSent(false);
                      setMode('reset');
                    }}
                  >
                    Forgot Password / Use Recovery Key?
                  </Button>
                  <Button
                    type="submit"
                    variant="contained"
                    disabled={busy}
                    sx={{
                      fontWeight: 800,
                      background: 'linear-gradient(135deg, #38BDF8 0%, #2563EB 100%)',
                      color: '#F8FAFC',
                      boxShadow: '0 4px 14px rgba(37, 99, 235, 0.38)',
                      '&:hover': {
                        background: 'linear-gradient(135deg, #60CEFB 0%, #3B82F6 100%)',
                      },
                    }}
                  >
                    {busy ? <CircularProgress size={18} sx={{ color: '#F8FAFC' }} /> : 'Log In & Start Session'}
                  </Button>
                </Box>
              </Box>
            )}

            {mode === 'register' && (
              <Box
                component="form"
                onSubmit={handleRegisterSubmit}
                sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}
              >
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  <TextField
                    size="small"
                    label="Username"
                    placeholder="ali_trader"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value.replace(/\s+/g, ''))}
                    required
                  />
                  <TextField
                    size="small"
                    label="Display Name"
                    placeholder="Ali Trader"
                    value={regDisplayName}
                    onChange={(e) => setRegDisplayName(e.target.value)}
                  />
                </Box>
                <TextField
                  size="small"
                  type="email"
                  label="Email Address"
                  placeholder="ali@example.com"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  required
                  fullWidth
                />
                <TextField
                  size="small"
                  type="password"
                  label="Password (min 6 chars)"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                  fullWidth
                />

                <Box>
                  <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
                    STARTING VIRTUAL BALANCE (USDT)
                  </Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 0.6, mb: 1 }}>
                    {STARTING_BALANCE_PRESETS.map((amt) => (
                      <Chip
                        key={amt}
                        size="small"
                        clickable
                        label={`$${amt.toLocaleString()}`}
                        onClick={() => setRegBalance(String(amt))}
                        sx={{
                          borderColor:
                            Number(regBalance) === amt ? '#00e5ff' : 'rgba(255,255,255,0.12)',
                          color: Number(regBalance) === amt ? '#00e5ff' : 'text.secondary',
                        }}
                      />
                    ))}
                  </Box>
                  <TextField
                    size="small"
                    label="Custom Starting USDT"
                    value={regBalance}
                    onChange={(e) => setRegBalance(e.target.value.replace(/[^0-9.]/g, ''))}
                    fullWidth
                  />
                </Box>

                <Button
                  type="submit"
                  variant="contained"
                  disabled={busy}
                  sx={{
                    mt: 0.5,
                    fontWeight: 800,
                    background: 'linear-gradient(135deg, #38BDF8 0%, #2563EB 100%)',
                    color: '#F8FAFC',
                    boxShadow: '0 4px 14px rgba(37, 99, 235, 0.38)',
                    '&:hover': {
                      background: 'linear-gradient(135deg, #60CEFB 0%, #3B82F6 100%)',
                    },
                  }}
                >
                  {busy ? <CircularProgress size={18} sx={{ color: '#F8FAFC' }} /> : 'Create Account & Get 6-Digit OTP'}
                </Button>
              </Box>
            )}

            {mode === 'verify' && (
              <Box
                component="form"
                onSubmit={handleVerifyOtpSubmit}
                sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}
              >
                <Typography sx={{ fontWeight: 800, color: '#00e5ff' }}>
                  Verify 6-Digit Security Code
                </Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  Account: <strong>{pendingEmail || pendingUsername}</strong> (valid for 10 minutes)
                </Typography>

                {previewOtpCode && (
                  <Box
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: 'rgba(0, 229, 255, 0.08)',
                      border: '1px dashed rgba(0, 229, 255, 0.4)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 1,
                    }}
                  >
                    <Box>
                      <Typography variant="caption" sx={{ color: '#00e5ff', fontWeight: 800, display: 'block' }}>
                        INSTANT LOCAL SECURITY OTP ($0 ZERO-SMTP MODE)
                      </Typography>
                      <Typography
                        sx={{
                          fontFamily: "'JetBrains Mono', monospace",
                          fontSize: '1.35rem',
                          fontWeight: 800,
                          letterSpacing: '4px',
                          color: '#f8fafc',
                        }}
                      >
                        {previewOtpCode}
                      </Typography>
                    </Box>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => setOtpCode(previewOtpCode)}
                    >
                      Auto-Fill Code
                    </Button>
                  </Box>
                )}

                {recoveryKeyIssued && (
                  <Box
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: 'rgba(255, 171, 0, 0.08)',
                      border: '1px solid rgba(255, 171, 0, 0.35)',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        <KeyIcon sx={{ fontSize: 16, color: '#ffab00' }} />
                        <Typography variant="caption" sx={{ color: '#ffab00', fontWeight: 800 }}>
                          ONE-TIME MASTER RECOVERY KEY (SAVE THIS)
                        </Typography>
                      </Box>
                      <Button
                        size="small"
                        startIcon={<ContentCopyIcon sx={{ fontSize: 14 }} />}
                        onClick={() => handleCopy(recoveryKeyIssued, 'recovery')}
                        sx={{ fontSize: '0.72rem', color: '#ffab00' }}
                      >
                        {copiedText === 'recovery' ? 'Copied!' : 'Copy Key'}
                      </Button>
                    </Box>
                    <Typography
                      sx={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontWeight: 800,
                        fontSize: '0.95rem',
                        mt: 0.5,
                      }}
                    >
                      {recoveryKeyIssued}
                    </Typography>
                  </Box>
                )}

                <TextField
                  size="small"
                  label="Enter 6-Digit OTP Code"
                  placeholder="123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputProps={{ maxLength: 6, style: { letterSpacing: '6px', fontWeight: 800 } }}
                  required
                  fullWidth
                />

                <Box sx={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <Button size="small" variant="outlined" onClick={() => setMode('login')}>
                      Back
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={busy}
                      onClick={() => handleResendCode('signup_verify')}
                    >
                      Resend OTP
                    </Button>
                  </Box>
                  <Button
                    type="submit"
                    variant="contained"
                    disabled={busy || otpCode.length !== 6}
                  >
                    {busy ? <CircularProgress size={18} /> : 'Verify & Activate Account'}
                  </Button>
                </Box>
              </Box>
            )}

            {mode === 'reset' && (
              <Box
                component="form"
                onSubmit={handleResetPasswordSubmit}
                sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}
              >
                <Typography sx={{ fontWeight: 800, color: '#00e5ff' }}>
                  Recover Virtual Account Password
                </Typography>

                <TextField
                  size="small"
                  label="Registered Email or Username"
                  value={resetIdentifier}
                  onChange={(e) => setResetIdentifier(e.target.value)}
                  required
                  fullWidth
                />

                <Box sx={{ display: 'flex', gap: 1 }}>
                  <Chip
                    clickable
                    label="Use 6-Digit Reset OTP"
                    onClick={() => setResetMethod('otp')}
                    sx={{
                      borderColor: resetMethod === 'otp' ? '#00e5ff' : 'rgba(255,255,255,0.12)',
                      color: resetMethod === 'otp' ? '#00e5ff' : 'text.secondary',
                    }}
                  />
                  <Chip
                    clickable
                    label="Use Master Recovery Key"
                    onClick={() => setResetMethod('recovery')}
                    sx={{
                      borderColor: resetMethod === 'recovery' ? '#ffab00' : 'rgba(255,255,255,0.12)',
                      color: resetMethod === 'recovery' ? '#ffab00' : 'text.secondary',
                    }}
                  />
                </Box>

                {resetMethod === 'otp' ? (
                  <>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={busy}
                      onClick={handleRequestResetOtp}
                    >
                      {resetOtpSent ? 'Resend 6-Digit Reset OTP' : 'Generate 6-Digit Reset OTP'}
                    </Button>
                    {resetOtpSent && previewOtpCode && (
                      <Box
                        sx={{
                          p: 1.25,
                          borderRadius: 2,
                          bgcolor: 'rgba(0, 229, 255, 0.08)',
                          border: '1px dashed rgba(0, 229, 255, 0.4)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <Typography sx={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 800 }}>
                          Reset OTP: {previewOtpCode}
                        </Typography>
                        <Button size="small" onClick={() => setResetCode(previewOtpCode)}>
                          Auto-Fill
                        </Button>
                      </Box>
                    )}
                    <TextField
                      size="small"
                      label="6-Digit Reset OTP"
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      required
                      fullWidth
                    />
                  </>
                ) : (
                  <TextField
                    size="small"
                    label="Master Recovery Key (ECLV-XXXX-XXXX-XXXX)"
                    value={resetRecoveryKey}
                    onChange={(e) => setResetRecoveryKey(e.target.value.toUpperCase())}
                    required
                    fullWidth
                  />
                )}

                <TextField
                  size="small"
                  type="password"
                  label="New Password (min 6 chars)"
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  required
                  fullWidth
                />

                <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.5 }}>
                  <Button size="small" variant="outlined" onClick={() => setMode('login')}>
                    Back to Sign In
                  </Button>
                  <Button type="submit" variant="contained" disabled={busy}>
                    {busy ? <CircularProgress size={18} /> : 'Reset Password & Sign In'}
                  </Button>
                </Box>
              </Box>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default VirtualAccountModal;
